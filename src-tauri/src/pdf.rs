//! Screenplay layout and PDF export.
//!
//! This is a deliberate port of `src/lib/pagination.ts`. Both engines lay
//! text out in PDF points on US Letter (612 × 792) at Courier 12 pt, using
//! 54 lines per page. Preview and PDF must stay in step.

use printpdf::*;
use serde::{Deserialize, Serialize};

pub const PAGE_W: f32 = 612.0;
pub const PAGE_H: f32 = 792.0;
pub const LINE_H: f32 = 12.0;
pub const LINES_PER_PAGE: usize = 54;
pub const BODY_TOP: f32 = 72.0;
pub const PAGE_NUMBER_Y: f32 = 36.0;
pub const CHAR_W: f32 = 7.2;
const MM_PER_PT: f32 = 25.4 / 72.0;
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

/// Reduce typography to characters the built-in Courier font can draw.
/// Mirrors `sanitizeForLayout` in TypeScript, including expanding `…` to `...`.
pub fn sanitize(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let code = ch as u32;
        match ch {
            '\u{2014}' | '\u{2013}' => out.push('-'),
            '\n' | '\r' => out.push(ch),
            '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => out.push('\''),
            '\u{201C}' | '\u{201D}' | '\u{201E}' => out.push('"'),
            '\u{2026}' => out.push_str("..."),
            '\u{00A0}' | '\u{2007}' | '\u{202F}' | '\t' => out.push(' '),
            '\u{200B}' | '\u{FEFF}' => {}
            _ if (0x20..=0x7e).contains(&code) => out.push(ch),
            _ if (0xa0..=0xff).contains(&code) => out.push(ch),
            _ => out.push('?'),
        }
    }
    out
}

/// Word-wrap one logical line to a fixed number of characters.
pub fn wrap_line(raw: &str, max_chars: usize) -> Vec<String> {
    let line = sanitize(raw)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if line.is_empty() {
        return vec![String::new()];
    }

    let mut words: Vec<String> = Vec::new();
    for word in line.split(' ') {
        let len = word.chars().count();
        if len <= max_chars {
            words.push(word.to_string());
        } else {
            let chars: Vec<char> = word.chars().collect();
            let mut start = 0;
            while start < chars.len() {
                let end = (start + max_chars).min(chars.len());
                words.push(chars[start..end].iter().collect());
                start = end;
            }
        }
    }

    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut current_len = 0usize;
    for word in words {
        let wlen = word.chars().count();
        if current.is_empty() {
            current = word;
            current_len = wlen;
        } else if current_len + 1 + wlen <= max_chars {
            current.push(' ');
            current.push_str(&word);
            current_len += 1 + wlen;
        } else {
            out.push(std::mem::take(&mut current));
            current = word;
            current_len = wlen;
        }
    }
    if !current.is_empty() {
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
        .map(|b| {
            let text = b.text.trim();
            if text.is_empty() {
                0
            } else {
                text.split_whitespace().count()
            }
        })
        .sum()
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

pub fn render_pdf(project: &Project, include_title_page: bool) -> Result<Vec<u8>, String> {
    let pages = build_pages(project, include_title_page);
    let title = if project.title.trim().is_empty() {
        "Untitled screenplay".to_string()
    } else {
        project.title.trim().to_string()
    };

    let (doc, page1, layer1) = PdfDocument::new(
        &title,
        Mm(PAGE_W * MM_PER_PT),
        Mm(PAGE_H * MM_PER_PT),
        "Script",
    );
    let regular = doc
        .add_builtin_font(BuiltinFont::Courier)
        .map_err(|e| format!("Could not prepare the PDF font: {e}"))?;
    let bold = doc
        .add_builtin_font(BuiltinFont::CourierBold)
        .map_err(|e| format!("Could not prepare the PDF font: {e}"))?;
    let italic = doc
        .add_builtin_font(BuiltinFont::CourierOblique)
        .map_err(|e| format!("Could not prepare the PDF font: {e}"))?;

    for (idx, lines) in pages.iter().enumerate() {
        let (page_idx, layer_idx) = if idx == 0 {
            (page1, layer1)
        } else {
            doc.add_page(
                Mm(PAGE_W * MM_PER_PT),
                Mm(PAGE_H * MM_PER_PT),
                format!("Page {}", idx + 1),
            )
        };
        let layer = doc.get_page(page_idx).get_layer(layer_idx);
        for line in lines {
            let width = line.text.chars().count() as f32 * CHAR_W;
            let draw_x = match line.align {
                Align::Left => line.x,
                Align::Right => line.x - width,
                Align::Center => line.x - width / 2.0,
            };
            let baseline_from_top = line.y_top + BASELINE_OFFSET;
            let y_pt = PAGE_H - baseline_from_top;
            layer.use_text(
                line.text.clone(),
                12.0,
                Mm(draw_x * MM_PER_PT),
                Mm(y_pt * MM_PER_PT),
                if line.bold {
                    &bold
                } else if line.italic {
                    &italic
                } else {
                    &regular
                },
            );
        }
    }

    doc.save_to_bytes()
        .map_err(|e| format!("Could not build the PDF: {e}"))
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
        let bytes = render_pdf(&project, true).expect("PDF renders");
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
