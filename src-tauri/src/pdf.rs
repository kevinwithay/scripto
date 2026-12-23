//! Screenplay layout and PDF export.
//!
//! This is a deliberate port of `src/lib/pagination.ts`. Both engines lay
//! text out in PDF points on US Letter (612 × 792) at Courier 12 pt, using
//! 54 lines per page. Preview and PDF must stay in step.

use miniz_oxide::deflate::compress_to_vec_zlib;
use pdf_writer::types::TextRenderingMode;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str, TextStr};
use serde::{Deserialize, Serialize};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

// Explicit path: examples/export_pdf.rs includes this file from elsewhere.
#[path = "pdf_fonts.rs"]
mod fonts;
use fonts::{Fonts, Run};

pub const PAGE_W: f32 = 612.0;
pub const PAGE_H: f32 = 792.0;
pub const LINE_H: f32 = 12.0;
pub const LINES_PER_PAGE: usize = 54;
pub const BODY_TOP: f32 = 72.0;
pub const PAGE_NUMBER_Y: f32 = 36.0;
/// Distance from the top of a 12 pt line box to the text baseline.
const BASELINE_OFFSET: f32 = 9.4;

/* ------------------------------------------------------------------ */
/* Input types (deserialised from the frontend)                        */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TitlePage {
    pub author: String,
    pub credit: String,
    pub based_on: String,
    pub draft_date: String,
    pub contact: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct Block {
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub title: String,
    pub blocks: Vec<Block>,
    pub title_page: TitlePage,
    pub include_title_page: bool,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            title: String::new(),
            blocks: Vec::new(),
            title_page: TitlePage::default(),
            include_title_page: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSummary {
    pub pages: usize,
    pub script_pages: usize,
    pub words: usize,
    pub path: String,
    /// Characters no font on this device could draw (printed as "?").
    pub missing: String,
}

/* ------------------------------------------------------------------ */
/* Layout primitives                                                   */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Left,
    Right,
    Center,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineKind {
    Text,
    PageNumber,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlacedLine {
    pub text: String,
    pub x: f32,
    pub y_top: f32,
    pub align: Align,
    pub bold: bool,
    pub italic: bool,
    pub kind: LineKind,
}

#[derive(Debug, Clone)]
struct SlotLine {
    text: String,
    x: f32,
    align: Align,
    bold: bool,
    italic: bool,
    kind: LineKind,
    slot: usize,
}

#[derive(Debug, Clone, Copy)]
struct Geo {
    x: f32,
    chars: usize,
    align: Align,
}

fn geometry(kind: &str) -> Geo {
    match kind {
        "scene_heading" | "action" | "shot" | "general" => Geo {
            x: 108.0,
            chars: 60,
            align: Align::Left,
        },
        "character" => Geo {
            x: 266.4,
            chars: 23,
            align: Align::Left,
        },
        "dialogue" => Geo {
            x: 180.0,
            chars: 35,
            align: Align::Left,
        },
        "parenthetical" => Geo {
            x: 223.2,
            chars: 25,
            align: Align::Left,
        },
        "transition" => Geo {
            x: 540.0,
            chars: 30,
            align: Align::Right,
        },
        _ => Geo {
            x: 108.0,
            chars: 60,
            align: Align::Left,
        },
    }
}

fn is_uppercase_kind(kind: &str) -> bool {
    matches!(kind, "scene_heading" | "character" | "transition" | "shot")
}

/// Reduce typography to plain typewriter characters, expanding `…` to `...`.
/// Letters of any script pass through and get an embedded font. Mirrors
/// `sanitizeForLayout` in TypeScript.
pub fn sanitize(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.nfc() {
        match ch {
            '\u{2014}' | '\u{2013}' => out.push('-'),
            '\n' | '\r' => out.push(ch),
            '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => out.push('\''),
            '\u{201C}' | '\u{201D}' | '\u{201E}' => out.push('"'),
            '\u{2026}' => out.push_str("..."),
            '\u{00A0}' | '\u{2007}' | '\u{202F}' | '\t' => out.push(' '),
            '\u{200B}' | '\u{FEFF}' | '\u{FE00}'..='\u{FE0F}' => {}
            '\u{0}'..='\u{1F}' | '\u{7F}'..='\u{9F}' => out.push('?'),
            '\u{E000}'..='\u{F8FF}' | '\u{1F000}'..='\u{1FAFF}' => out.push('?'),
            _ => out.push(ch),
        }
    }
    out
}

/* Widths are whole units of 2.4 pt: a Courier character is 3 (7.2 pt), a
 * full-width East Asian character is 5 (12 pt), a combining mark is 0.
 * These rules mirror pagination.ts; src/lib/wrap-fixtures.json tests both. */
const NARROW: usize = 3;
const WIDE: usize = 5;
const NOT_AT_LINE_START: &str =
    "!),.:;?]}%'\"、。，．：；！？）］｝〕〉》」』】〙〗〟％・‥ーゝゞ々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ";
const NOT_AT_LINE_END: &str = "([{'\"（［｛〔〈《「『【〘〖〝";

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{1100}'..='\u{115F}' | '\u{3130}'..='\u{318F}' | '\u{A960}'..='\u{A97F}' | '\u{AC00}'..='\u{D7A3}')
}

fn is_ideographic(c: char) -> bool {
    matches!(c,
        '\u{2E80}'..='\u{303E}' | '\u{3041}'..='\u{312F}' | '\u{3190}'..='\u{A4CF}' | '\u{F900}'..='\u{FAFF}'
        | '\u{FE30}'..='\u{FE6F}' | '\u{FF01}'..='\u{FF60}' | '\u{FFE0}'..='\u{FFE6}' | '\u{20000}'..='\u{3FFFD}')
}

fn char_width(c: char) -> usize {
    match c {
        ' '..='~' => NARROW,
        '\u{200C}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' => 0,
        _ if is_combining_mark(c) => 0,
        _ if is_hangul(c) || is_ideographic(c) => WIDE,
        _ => NARROW,
    }
}

/// Chinese and Japanese wrap between characters; Korean and the rest at spaces.
fn can_break_between(before: char, after: char) -> bool {
    !NOT_AT_LINE_START.contains(after)
        && !NOT_AT_LINE_END.contains(before)
        && (is_ideographic(before) || is_ideographic(after))
}

/// Split a word at its allowed breaks, hard-breaking pieces too long for a line.
fn word_pieces(word: &str, max: usize) -> Vec<(String, usize)> {
    let mut pieces = Vec::new();
    let mut text = String::new();
    let mut width = 0;
    let mut previous: Option<char> = None;
    for c in word.chars() {
        let w = char_width(c);
        if w > 0 {
            if previous.is_some_and(|p| can_break_between(p, c)) || width + w > max {
                if !text.is_empty() {
                    pieces.push((std::mem::take(&mut text), width));
                }
                width = 0;
            }
            previous = Some(c);
        }
        text.push(c);
        width += w;
    }
    if !text.is_empty() {
        pieces.push((text, width));
    }
    pieces
}

/// Wrap one logical line to a width of `max_chars` Courier characters.
pub fn wrap_line(raw: &str, max_chars: usize) -> Vec<String> {
    let max = max_chars * NARROW;
    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut used = 0;
    for word in sanitize(raw).split_whitespace() {
        for (i, (piece, width)) in word_pieces(word, max).into_iter().enumerate() {
            let gap = if i == 0 && !current.is_empty() { NARROW } else { 0 };
            if !current.is_empty() && used + gap + width > max {
                out.push(std::mem::replace(&mut current, piece));
                used = width;
            } else {
                if gap > 0 {
                    current.push(' ');
                }
                current.push_str(&piece);
                used += gap + width;
            }
        }
    }
    if !current.is_empty() || out.is_empty() {
        out.push(current);
    }
    out
}

/// Wrap a block, keeping typed line breaks and inner blank lines.
pub fn wrap_block(raw: &str, max_chars: usize, uppercase: bool) -> Vec<String> {
    let mut text = sanitize(raw).replace("\r\n", "\n").replace('\r', "\n");
    text = text.trim().to_string();
    if text.is_empty() {
        return Vec::new();
    }
    if uppercase {
        text = text.to_uppercase();
    }
    let mut out: Vec<String> = Vec::new();
    for logical in text.split('\n') {
        out.extend(wrap_line(logical, max_chars));
    }
    while out.first().map(|s| s.is_empty()).unwrap_or(false) {
        out.remove(0);
    }
    while out.last().map(|s| s.is_empty()).unwrap_or(false) {
        out.pop();
    }
    out
}

fn block_lines(block: &Block) -> Vec<String> {
    if block.text.trim().is_empty() {
        return Vec::new();
    }
    let geo = geometry(&block.kind);
    wrap_block(&block.text, geo.chars, is_uppercase_kind(&block.kind))
}

/* ------------------------------------------------------------------ */
/* Character / speech groups                                           */
/* ------------------------------------------------------------------ */

fn strip_contd(name: &str) -> String {
    let t = name.trim();
    let lower = t.to_lowercase();
    if lower.ends_with("(cont'd)") {
        let cut = t.len() - "(cont'd)".len();
        t[..cut].trim().to_string()
    } else {
        t.to_string()
    }
}

fn cue_lines(name: &str, continued: bool) -> Vec<String> {
    let base = if continued {
        format!("{} (CONT'D)", strip_contd(name))
    } else {
        name.trim().to_string()
    };
    wrap_block(&base, geometry("character").chars, true)
}

struct SpeechChild {
    kind: String,
    lines: Vec<String>,
}

struct SpeechGroup {
    cue_lines: Vec<String>,
    children: Vec<SpeechChild>,
    total_lines: usize,
}

fn is_speech_child(kind: &str) -> bool {
    matches!(kind, "dialogue" | "parenthetical")
}

fn speech_group_at(blocks: &[Block], i: usize) -> Option<SpeechGroup> {
    let cue = &blocks[i];
    if cue.kind != "character" || cue.text.trim().is_empty() {
        return None;
    }
    let opening = cue_lines(&cue.text, false);
    let mut children: Vec<SpeechChild> = Vec::new();
    let mut j = i + 1;
    while j < blocks.len() && is_speech_child(&blocks[j].kind) {
        let lines = block_lines(&blocks[j]);
        if !lines.is_empty() {
            children.push(SpeechChild {
                kind: blocks[j].kind.clone(),
                lines,
            });
        }
        j += 1;
    }
    if children.is_empty() {
        return None;
    }
    let total_lines = children.iter().map(|c| c.lines.len()).sum();
    Some(SpeechGroup {
        cue_lines: opening,
        children,
        total_lines,
    })
}

fn line_count_at(blocks: &[Block], i: usize) -> usize {
    if let Some(group) = speech_group_at(blocks, i) {
        return group.cue_lines.len() + group.total_lines;
    }
    block_lines(&blocks[i]).len()
}

/* ------------------------------------------------------------------ */
/* Script pagination                                                   */
/* ------------------------------------------------------------------ */

struct RawPage {
    lines: Vec<SlotLine>,
}

struct State {
    pages: Vec<RawPage>,
    current: Vec<SlotLine>,
    cursor: usize,
}

impl State {
    fn new() -> Self {
        Self {
            pages: Vec::new(),
            current: Vec::new(),
            cursor: 0,
        }
    }

    fn flush(&mut self) {
        if !self.current.is_empty() {
            self.pages.push(RawPage {
                lines: std::mem::take(&mut self.current),
            });
        }
        self.cursor = 0;
    }

    fn new_page(&mut self) {
        self.flush();
    }

    fn push(&mut self, text: String, x: f32, align: Align, bold: bool, italic: bool, kind: LineKind) {
        self.current.push(SlotLine {
            text,
            x,
            align,
            bold,
            italic,
            kind,
            slot: self.cursor,
        });
        self.cursor += 1;
    }
}

fn regular_lines(block: &Block) -> Vec<(String, f32, Align, bool, bool, LineKind)> {
    if block.text.trim().is_empty() {
        return Vec::new();
    }
    let geo = geometry(&block.kind);
    let uppercase = is_uppercase_kind(&block.kind);
    let bold = uppercase || block.kind == "character";
    let italic = block.kind == "parenthetical";
    block_lines(block)
        .into_iter()
        .map(|text| (text, geo.x, geo.align, bold, italic, LineKind::Text))
        .collect()
}

/// Lay out the script body. Every page carries a page number line.
pub fn layout_script(blocks: &[Block]) -> Vec<Vec<PlacedLine>> {
    let mut st = State::new();
    let mut i = 0;

    while i < blocks.len() {
        let block = &blocks[i];
        if block.text.trim().is_empty() {
            i += 1;
            continue;
        }

        if let Some(group) = speech_group_at(blocks, i) {
            // Keep the character cue with at least two lines of the speech.
            let min_first = 2usize.min(group.total_lines);
            if st.cursor > 0 && st.cursor + 1 + group.cue_lines.len() + min_first > LINES_PER_PAGE {
                st.new_page();
            }

            if st.cursor > 0 {
                st.cursor += 1; // one blank line before a character cue
            }
            let mut cue = group.cue_lines.clone();
            if st.cursor + cue.len() > LINES_PER_PAGE {
                st.new_page();
                cue = cue_lines(&block.text, true);
            }
            for text in cue {
                st.push(text, geometry("character").x, Align::Left, true, false, LineKind::Text);
            }

            let mut child_index = 0;
            let mut line_index = 0;
            while child_index < group.children.len() {
                let child = &group.children[child_index];
                let geo = geometry(&child.kind);
                if st.cursor >= LINES_PER_PAGE {
                    st.new_page();
                    for text in cue_lines(&block.text, true) {
                        st.push(text, geometry("character").x, Align::Left, true, false, LineKind::Text);
                    }
                }
                let text = child.lines[line_index].clone();
                st.push(text, geo.x, geo.align, false, child.kind == "parenthetical", LineKind::Text);
                line_index += 1;
                if line_index >= child.lines.len() {
                    child_index += 1;
                    line_index = 0;
                }
            }

            i += 1;
            while i < blocks.len() && is_speech_child(&blocks[i].kind) {
                i += 1;
            }
            continue;
        }

        let lines = regular_lines(block);
        if lines.is_empty() {
            i += 1;
            continue;
        }

        let mut before = if st.cursor == 0 { 0 } else { 1 };

        // Scene headings must not be stranded at the foot of a page.
        if block.kind == "scene_heading" && st.cursor > 0 {
            let mut next_lines = 0usize;
            for j in (i + 1)..blocks.len() {
                let n = line_count_at(blocks, j);
                if n > 0 {
                    next_lines = n;
                    break;
                }
            }
            let extra = if next_lines > 0 { 1 + 2usize.min(next_lines) } else { 0 };
            let need = before + lines.len() + extra;
            if st.cursor + need > LINES_PER_PAGE {
                st.new_page();
                before = 0;
            }
        }

        // Avoid a widow: a two-line paragraph should not leave one line alone.
        if lines.len() >= 2 && block.kind != "scene_heading" && st.cursor > 0 {
            if st.cursor + before + 2 > LINES_PER_PAGE {
                st.new_page();
                before = 0;
            }
        }

        if st.cursor > 0 && st.cursor + before + lines.len() > LINES_PER_PAGE {
            st.new_page();
            before = 0;
        }

        if st.cursor == 0 {
            before = 0;
        }
        st.cursor += before;

        for (text, x, align, bold, italic, kind) in lines {
            if st.cursor >= LINES_PER_PAGE {
                st.new_page();
            }
            st.push(text, x, align, bold, italic, kind);
        }

        i += 1;
    }

    st.flush();
    if st.pages.is_empty() {
        st.pages.push(RawPage { lines: Vec::new() });
    }

    st.pages
        .iter()
        .enumerate()
        .map(|(idx, page)| {
            let mut lines: Vec<PlacedLine> = page
                .lines
                .iter()
                .map(|l| PlacedLine {
                    text: l.text.clone(),
                    x: l.x,
                    y_top: BODY_TOP + l.slot as f32 * LINE_H,
                    align: l.align,
                    bold: l.bold,
                    italic: l.italic,
                    kind: l.kind,
                })
                .collect();
            lines.push(PlacedLine {
                text: format!("{}.", idx + 1),
                x: 540.0,
                y_top: PAGE_NUMBER_Y,
                align: Align::Right,
                bold: false,
                italic: false,
                kind: LineKind::PageNumber,
            });
            lines
        })
        .collect()
}

/* ------------------------------------------------------------------ */
/* Title page                                                          */
/* ------------------------------------------------------------------ */

fn centered(text: String, y: f32, bold: bool) -> PlacedLine {
    PlacedLine {
        text,
        x: 306.0,
        y_top: y,
        align: Align::Center,
        bold,
        italic: false,
        kind: LineKind::Text,
    }
}

fn left_placed(text: String, x: f32, y: f32, bold: bool) -> PlacedLine {
    PlacedLine {
        text,
        x,
        y_top: y,
        align: Align::Left,
        bold,
        italic: false,
        kind: LineKind::Text,
    }
}

pub fn title_page_lines(project: &Project) -> Vec<PlacedLine> {
    let mut out: Vec<PlacedLine> = Vec::new();
    let tp = &project.title_page;

    let title = if project.title.trim().is_empty() {
        "Untitled screenplay".to_string()
    } else {
        project.title.trim().to_string()
    };
    let mut y = 234.0f32;
    for line in wrap_block(&title, 54, true) {
        out.push(centered(line, y, true));
        y += LINE_H;
    }

    y += 36.0;
    let credit = if tp.credit.trim().is_empty() {
        "Written by".to_string()
    } else {
        tp.credit.trim().to_string()
    };
    for line in wrap_block(&credit, 54, false) {
        out.push(centered(line, y, false));
        y += LINE_H;
    }
    y += LINE_H;

    let author = tp.author.trim();
    if !author.is_empty() {
        for line in wrap_block(author, 54, false) {
            out.push(centered(line, y, false));
            y += LINE_H;
        }
        y += LINE_H;
    }

    let based_on = tp.based_on.trim();
    if !based_on.is_empty() {
        for line in wrap_block(based_on, 54, false) {
            out.push(centered(line, y, false));
            y += LINE_H;
        }
        y += LINE_H;
    }

    let draft = tp.draft_date.trim();
    if !draft.is_empty() {
        for line in wrap_block(draft, 54, false) {
            out.push(centered(line, y, false));
            y += LINE_H;
        }
    }

    let contact_raw = tp.contact.replace("\r\n", "\n").replace('\r', "\n");
    let contact_trimmed = contact_raw.trim();
    if !contact_trimmed.is_empty() {
        let mut contact_lines: Vec<String> = Vec::new();
        for logical in contact_trimmed.split('\n') {
            contact_lines.extend(wrap_line(logical, 60));
        }
        while contact_lines.first().map(|s| s.is_empty()).unwrap_or(false) {
            contact_lines.remove(0);
        }
        while contact_lines.last().map(|s| s.is_empty()).unwrap_or(false) {
            contact_lines.pop();
        }
        if !contact_lines.is_empty() {
            let mut start_y = 708.0 - (contact_lines.len() as f32 - 1.0) * LINE_H;
            if start_y < y + 24.0 {
                start_y = y + 24.0;
            }
            for (idx, text) in contact_lines.into_iter().enumerate() {
                out.push(left_placed(text, 108.0, start_y + idx as f32 * LINE_H, false));
            }
        }
    }

    out
}

/* ------------------------------------------------------------------ */
/* Document assembly                                                   */
/* ------------------------------------------------------------------ */

pub fn build_pages(project: &Project, include_title_page: bool) -> Vec<Vec<PlacedLine>> {
    let mut pages: Vec<Vec<PlacedLine>> = Vec::new();
    if include_title_page {
        let title = title_page_lines(project);
        if !title.is_empty() {
            pages.push(title);
        }
    }
    pages.extend(layout_script(&project.blocks));
    pages
}

fn word_count(blocks: &[Block]) -> usize {
    blocks
        .iter()
        .map(|b| count_words(&b.text))
        .sum()
}

/// Chinese and Japanese have no spaces, so each character counts as a word.
/// Mirrors `countWords` in pagination.ts.
fn count_words(text: &str) -> usize {
    let is_word = |c: char| {
        matches!(c, '\u{3005}' | '\u{3041}'..='\u{3096}' | '\u{30A1}'..='\u{30FA}' | '\u{30FC}'
            | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3FFFD}')
    };
    let is_punctuation = |c: char| {
        matches!(c, '\u{3000}'..='\u{3004}' | '\u{3006}'..='\u{303F}' | '\u{30FB}' | '\u{FF00}'..='\u{FF0F}'
            | '\u{FF1A}'..='\u{FF20}' | '\u{FF3B}'..='\u{FF40}' | '\u{FF5B}'..='\u{FF65}')
    };
    let characters = text.chars().filter(|c| is_word(*c)).count();
    if characters == 0 {
        return text.split_whitespace().count();
    }
    characters
        + text
            .split(|c: char| c.is_whitespace() || is_word(c) || is_punctuation(c))
            .filter(|part| !part.is_empty())
            .count()
}

pub fn count_pages(project: &Project, include_title_page: bool) -> Result<(usize, usize, usize), String> {
    let script_pages = layout_script(&project.blocks).len();
    let title_pages = if include_title_page && !title_page_lines(project).is_empty() {
        1
    } else {
        0
    };
    Ok((script_pages + title_pages, script_pages, word_count(&project.blocks)))
}

pub struct RenderedPdf {
    pub bytes: Vec<u8>,
    /// Characters no font on this device could draw (printed as "?").
    pub missing: String,
}

pub fn render_pdf(project: &Project, include_title_page: bool) -> Result<RenderedPdf, String> {
    let pages = build_pages(project, include_title_page);
    let all_text: String = pages.iter().flatten().map(|l| l.text.as_str()).collect();
    render_pages(project, &pages, Fonts::new(&all_text))
}

fn render_pages(project: &Project, pages: &[Vec<PlacedLine>], mut fonts: Fonts) -> Result<RenderedPdf, String> {
    let title = match project.title.trim() {
        "" => "Untitled screenplay",
        title => title,
    };
    let mut last_ref = 0;
    let mut next = || {
        last_ref += 1;
        Ref::new(last_ref)
    };
    let (catalog, tree, info, resources) = (next(), next(), next(), next());

    let mut pdf = Pdf::new();
    pdf.catalog(catalog).pages(tree);
    pdf.document_info(info).title(TextStr(title)).creator(TextStr("Scripto"));

    let mut page_refs = Vec::with_capacity(pages.len());
    for lines in pages {
        let mut content = Content::new();
        content.begin_text();
        for line in lines {
            draw_line(&mut content, line, &mut fonts);
        }
        content.end_text();

        let (page_ref, content_ref) = (next(), next());
        page_refs.push(page_ref);
        let mut page = pdf.page(page_ref);
        page.parent(tree)
            .media_box(Rect::new(0.0, 0.0, PAGE_W, PAGE_H))
            .contents(content_ref)
            .pair(Name(b"Resources"), resources);
        page.finish();
        let packed = compress_to_vec_zlib(content.finish().as_slice(), 6);
        pdf.stream(content_ref, &packed).filter(Filter::FlateDecode);
    }
    pdf.pages(tree).count(page_refs.len() as i32).kids(page_refs);

    let mut font_refs = Vec::new();
    for (name, base) in COURIER {
        let id = next();
        pdf.type1_font(id).base_font(Name(base)).encoding_predefined(Name(b"WinAnsiEncoding"));
        font_refs.push((String::from_utf8_lossy(name).into_owned(), id));
    }
    for (i, id) in fonts.write(&mut pdf, &mut next)?.into_iter().enumerate() {
        font_refs.push((Fonts::resource_name(i), id));
    }
    let mut dict = pdf.indirect(resources).dict();
    let mut font_dict = dict.insert(Name(b"Font")).dict();
    for (name, id) in &font_refs {
        font_dict.pair(Name(name.as_bytes()), *id);
    }
    font_dict.finish();
    dict.finish();

    Ok(RenderedPdf { bytes: pdf.finish(), missing: fonts.missing.iter().collect() })
}

/// Resource names and the built-in PDF fonts behind them.
const COURIER: [(&[u8], &[u8]); 3] = [(b"CR", b"Courier"), (b"CB", b"Courier-Bold"), (b"CI", b"Courier-Oblique")];

fn draw_line(content: &mut Content, line: &PlacedLine, fonts: &mut Fonts) {
    let runs = fonts.runs(&line.text, line.bold, line.italic);
    let natural: f32 = runs.iter().map(Run::width).sum();
    // Proportional fallback fonts can run wider than the Courier grid assumed;
    // squeeze such a line instead of letting it leave the page.
    let limit = if line.align == Align::Left { 540.0 - line.x } else { 432.0 };
    let squeeze = if natural > limit { limit / natural } else { 1.0 };
    let width = natural * squeeze;
    let mut x = match line.align {
        Align::Left => line.x,
        Align::Right => line.x - width,
        Align::Center => line.x - width / 2.0,
    };
    let y = PAGE_H - (line.y_top + BASELINE_OFFSET);

    for run in &runs {
        match run {
            Run::Courier { bytes, .. } => {
                let (name, _) = COURIER[if line.bold { 1 } else if line.italic { 2 } else { 0 }];
                content
                    .set_font(Name(name), 12.0)
                    .set_text_matrix([squeeze, 0.0, 0.0, 1.0, x, y])
                    .show(Str(bytes));
            }
            Run::Embedded { font, glyphs, fake_bold, fake_italic, actual_text, .. } => {
                if let Some(text) = actual_text {
                    content
                        .begin_marked_content_with_properties(Name(b"Span"))
                        .properties()
                        .actual_text(TextStr(text));
                }
                let name = Fonts::resource_name(*font);
                content.set_font(Name(name.as_bytes()), 12.0);
                if *fake_bold {
                    content.set_text_rendering_mode(TextRenderingMode::FillStroke).set_line_width(0.4);
                }
                let slant = if *fake_italic { 0.21 } else { 0.0 };
                for glyph in glyphs {
                    content
                        .set_text_matrix([squeeze, 0.0, slant, 1.0, x + glyph.x * squeeze, y + glyph.y])
                        .show(Str(&glyph.id.to_be_bytes()));
                }
                if *fake_bold {
                    content.set_text_rendering_mode(TextRenderingMode::Fill);
                }
                if actual_text.is_some() {
                    content.end_marked_content();
                }
            }
        }
        x += run.width() * squeeze;
    }
}

/// Page counts and words for a dry run (useful in tests and diagnostics).
#[allow(dead_code)]
pub fn summarize(project: &Project, include_title_page: bool) -> Result<PdfSummary, String> {
    let (pages, script_pages, words) = count_pages(project, include_title_page)?;
    Ok(PdfSummary {
        pages,
        script_pages,
        words,
        path: String::new(),
        missing: String::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(id: &str, kind: &str, text: &str) -> Block {
        Block {
            id: id.to_string(),
            kind: kind.to_string(),
            text: text.to_string(),
        }
    }

    #[test]
    fn sanitize_matches_typescript_rules() {
        assert_eq!(sanitize("A — B…"), "A - B...");
        assert_eq!(sanitize("“Hi” ‘there’"), "\"Hi\" 'there'");
        assert_eq!(sanitize("line\r\nnext"), "line\r\nnext");
        assert_eq!(sanitize("tide\u{00A0}chart"), "tide chart");
    }

    #[test]
    fn counts_words_like_the_preview() {
        assert_eq!(count_words("She waits - alone."), 4);
        assert_eq!(count_words("陈伟走进厨房，看见 a letter。"), 10);
        assert_eq!(count_words("안녕하세요 여러분"), 2);
    }

    #[test]
    fn wraps_exactly_like_the_preview() {
        #[derive(Deserialize)]
        struct Fixture {
            name: String,
            text: String,
            max: usize,
            lines: Vec<String>,
        }
        let fixtures: Vec<Fixture> =
            serde_json::from_str(include_str!("../../src/lib/wrap-fixtures.json")).unwrap();
        for f in fixtures {
            assert_eq!(wrap_line(&f.text, f.max), f.lines, "{}", f.name);
        }
    }

    fn one_line(text: &str) -> Project {
        Project { title: text.into(), blocks: vec![block("1", "action", text)], ..Default::default() }
    }

    #[test]
    fn latin_scripts_embed_nothing() {
        let pdf = render_pdf(&one_line("Café — “naïve”"), true).unwrap();
        assert_eq!(pdf.missing, "");
        assert!(!pdf.bytes.windows(9).any(|w| w == b"/FontFile"));
    }

    #[test]
    fn reports_characters_without_a_font() {
        let project = one_line("Hi 你好你");
        let pages = build_pages(&project, false);
        let pdf = render_pages(&project, &pages, Fonts::without_system_fonts()).unwrap();
        assert_eq!(pdf.missing, "你好");
    }

    /// Every Mac has fonts for these scripts; other test machines may not.
    #[cfg(target_os = "macos")]
    #[test]
    fn embeds_system_fonts_for_other_scripts() {
        let pdf = render_pdf(&one_line("你好 こんにちは 안녕 Привет தமிழ் हिन्दी مرحبا ไทย"), true).unwrap();
        assert_eq!(pdf.missing, "");
        assert!(pdf.bytes.windows(9).any(|w| w == b"/FontFile"));
        assert!(pdf.bytes.len() < 400_000, "subset expected, got {} bytes", pdf.bytes.len());
    }

    #[test]
    fn wrap_line_breaks_long_words() {
        assert_eq!(wrap_line("one two three four", 10), vec!["one two", "three four"]);
        assert_eq!(wrap_line("abcdefghijkl", 5), vec!["abcde", "fghij", "kl"]);
        assert_eq!(wrap_line("", 10), vec![""]);
    }

    #[test]
    fn wrap_block_keeps_inner_blank_lines() {
        let lines = wrap_block("First para.\n\nSecond para.", 60, false);
        assert_eq!(lines, vec!["First para.", "", "Second para."]);
        assert!(wrap_block("   \n  ", 60, false).is_empty());
    }

    #[test]
    fn dialogue_wraps_at_35_characters() {
        let text = "Harbour, this is Kestrel Two. Manifest says one passenger. Confirm?";
        let lines = wrap_block(text, 35, false);
        assert!(lines.len() >= 2);
        assert!(lines.iter().all(|l| l.chars().count() <= 35));
        assert_eq!(lines.join(" "), text);
    }

    #[test]
    fn long_dialogue_adds_contd_on_the_next_page() {
        let mut blocks = vec![block("h", "scene_heading", "INT. FERRY CABIN - NIGHT")];
        blocks.push(block("c", "character", "DANIEL"));
        let speech = (0..360).map(|n| format!("word{n}")).collect::<Vec<_>>().join(" ");
        blocks.push(block("d", "dialogue", &speech));

        let pages = layout_script(&blocks);
        assert!(pages.len() >= 2);
        let second = &pages[1];
        assert!(second.iter().any(|l| l.text.contains("(CONT'D)")), "expected a CONT'D cue on page 2");
        assert_eq!(second.last().unwrap().text, "2.");
    }

    #[test]
    fn title_page_contains_title_credit_author_contact() {
        let project = Project {
            title: "The Last Ferry".into(),
            blocks: vec![],
            title_page: TitlePage {
                author: "Avery Lim".into(),
                credit: "Written by".into(),
                based_on: String::new(),
                draft_date: "Sample draft".into(),
                contact: "AVERY LIM\nhello@example.com".into(),
            },
            include_title_page: true,
        };
        let lines = title_page_lines(&project);
        let texts: Vec<&str> = lines.iter().map(|l| l.text.as_str()).collect();
        assert!(texts.contains(&"THE LAST FERRY"));
        assert!(texts.contains(&"Written by"));
        assert!(texts.contains(&"Avery Lim"));
        assert!(texts.contains(&"AVERY LIM"));
        assert_eq!(lines[0].align, Align::Center);
        assert_eq!(lines.last().unwrap().x, 108.0);
    }

    #[test]
    fn pdf_renders_with_expected_page_count() {
        let project = Project {
            title: "Test Script".into(),
            blocks: vec![
                block("1", "scene_heading", "INT. ROOM - DAY"),
                block("2", "action", "A chair. A window."),
                block("3", "character", "MARA"),
                block("4", "dialogue", "Hello."),
            ],
            title_page: TitlePage {
                credit: "Written by".into(),
                author: "Tester".into(),
                ..Default::default()
            },
            include_title_page: true,
        };
        let bytes = render_pdf(&project, true).expect("PDF renders").bytes;
        assert!(bytes.starts_with(b"%PDF-1."));
        assert!(bytes.len() > 800);
        let (pages, script_pages, _) = count_pages(&project, true).unwrap();
        assert_eq!(script_pages, 1);
        assert_eq!(pages, 2);
    }

    #[test]
    fn every_page_number_is_present() {
        let mut blocks = Vec::new();
        for n in 0..10 {
            blocks.push(block(&format!("h{n}"), "scene_heading", &format!("INT. ROOM {n} - DAY")));
            blocks.push(block(&format!("a{n}"), "action", "A line of action that takes up some space on the page."));
        }
        let pages = layout_script(&blocks);
        for (idx, page) in pages.iter().enumerate() {
            let number = format!("{}.", idx + 1);
            assert!(page.iter().any(|l| l.text == number && l.kind == LineKind::PageNumber));
        }
    }
}
