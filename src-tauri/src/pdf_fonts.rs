//! Fonts for text the built-in PDF Courier cannot draw.
//!
//! Courier covers Latin-1 only. Anything else is matched to a font installed
//! on this device, shaped, and embedded as a subset holding just the glyphs
//! the script uses. Purely Latin scripts never touch the system fonts.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use fontdb::{Database, Family, Query, Stretch, Style, Weight, ID};
use miniz_oxide::deflate::compress_to_vec_zlib;
use pdf_writer::types::{CidFontType, FontFlags, SystemInfo, UnicodeCmap};
use pdf_writer::{Filter, Finish, Name, Pdf, Rect, Ref, Str};
use rustybuzz::ttf_parser::{self, GlyphId, OutlineBuilder, Permissions, RawFace, Tag};
use rustybuzz::{Direction, Face, UnicodeBuffer};
use subsetter::GlyphRemapper;
use unicode_bidi::{BidiInfo, Level};
use unicode_normalization::char::is_combining_mark;

use super::is_ideographic;

const FONT_SIZE: f32 = 12.0;
const COURIER_ADVANCE: f32 = 7.2;

/// Families tried in order before falling back to any font with the glyph.
/// Typewriter faces come first so Cyrillic, Greek etc. match the Courier page.
const TYPEWRITER: &[&str] = &[
    "Courier New", "Liberation Mono", "Noto Sans Mono", "DejaVu Sans Mono", "Menlo", "Consolas",
];
const CHINESE: &[&str] = &[
    "PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC",
    "Source Han Sans SC", "WenQuanYi Micro Hei", "SimSun", "PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC",
];
const JAPANESE: &[&str] = &[
    "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", "MS Gothic", "Noto Sans CJK JP", "Noto Sans JP",
];
const KOREAN: &[&str] = &["Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR"];
const GENERAL: &[&str] = &[
    "Noto Sans", "Arial", "Segoe UI", "Segoe UI Symbol", "Tahoma", "Nirmala UI", "Leelawadee UI", "DejaVu Sans",
    // macOS keeps one family per script.
    "Tamil Sangam MN", "Kohinoor Devanagari", "Kohinoor Bangla", "Kohinoor Telugu", "Kohinoor Gujarati",
    "Malayalam Sangam MN", "Noto Sans Kannada", "Gurmukhi Sangam MN", "Sinhala Sangam MN", "Thonburi",
    "Khmer Sangam MN", "Lao Sangam MN", "Noto Sans Myanmar", "Geeza Pro", "Arial Hebrew", "Arial Unicode MS",
];

pub struct Glyph {
    pub id: u16,
    pub x: f32,
    pub y: f32,
}

/// Text in one font, in visual (left to right) order.
pub enum Run {
    Courier { bytes: Vec<u8>, width: f32 },
    Embedded {
        font: usize,
        glyphs: Vec<Glyph>,
        width: f32,
        fake_bold: bool,
        fake_italic: bool,
        /// The source text, when the glyphs alone would not copy out correctly.
        actual_text: Option<String>,
    },
}

impl Run {
    pub fn width(&self) -> f32 {
        match self {
            Run::Courier { width, .. } | Run::Embedded { width, .. } => *width,
        }
    }
}

struct Embedded {
    id: ID,
    name: String,
    data: Vec<u8>,
    index: u32,
    bold: bool,
    italic: bool,
    remapper: GlyphRemapper,
    /// New glyph id → the text it stands for, so copy and search work.
    text: BTreeMap<u16, String>,
}

pub struct Fonts {
    db: Option<Database>,
    families: Vec<&'static str>,
    preferred: HashMap<(bool, bool), Vec<ID>>,
    matches: HashMap<(String, bool, bool), Option<usize>>,
    coverage: Coverage,
    embedded: Vec<Embedded>,
    /// Characters no installed font could draw; printed as "?".
    pub missing: BTreeSet<char>,
}

fn in_courier(c: char) -> bool {
    matches!(c, ' '..='~' | '\u{a0}'..='\u{ff}')
}

fn joins_previous(c: char) -> bool {
    is_combining_mark(c) || matches!(c, '\u{200c}' | '\u{200d}')
}

fn invisible(c: char) -> bool {
    matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}')
}

fn mirrored(c: char) -> char {
    match c {
        '(' => ')',
        ')' => '(',
        '[' => ']',
        ']' => '[',
        '{' => '}',
        '}' => '{',
        '<' => '>',
        '>' => '<',
        '«' => '»',
        '»' => '«',
        other => other,
    }
}

struct NoOutline;
impl OutlineBuilder for NoOutline {
    fn move_to(&mut self, _: f32, _: f32) {}
    fn line_to(&mut self, _: f32, _: f32) {}
    fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
    fn close(&mut self) {}
}

/// Which of `chars` the face can print: it must allow embedding and have real
/// outlines (not just bitmaps or colour layers).
fn printable(data: &[u8], index: u32, chars: &[char]) -> Vec<bool> {
    let none = vec![false; chars.len()];
    let Ok(face) = ttf_parser::Face::parse(data, index) else {
        return none;
    };
    let tables = face.tables();
    if (tables.glyf.is_none() && tables.cff.is_none())
        || face.permissions() == Some(Permissions::Restricted)
        || !face.is_subsetting_allowed()
    {
        return none;
    }
    chars
        .iter()
        .map(|c| {
            face.glyph_index(*c)
                .is_some_and(|g| g.0 != 0 && face.outline_glyph(g, &mut NoOutline).is_some())
        })
        .collect()
}

type Coverage = HashMap<(ID, char), bool>;

/// True when the font draws all of `text`. Opens it only for unseen characters.
fn draws(db: &Database, coverage: &mut Coverage, id: ID, text: &str) -> bool {
    let mut unseen: Vec<char> =
        text.chars().filter(|c| !invisible(*c) && !coverage.contains_key(&(id, *c))).collect();
    if !unseen.is_empty() {
        unseen.sort_unstable();
        unseen.dedup();
        let found = db
            .with_face_data(id, |data, index| printable(data, index, &unseen))
            .unwrap_or_else(|| vec![false; unseen.len()]);
        coverage.extend(unseen.into_iter().map(|c| (id, c)).zip(found));
    }
    text.chars().all(|c| invisible(c) || coverage[&(id, c)])
}

impl Fonts {
    /// `script` is all text in the document; it decides which regional shapes
    /// the shared Chinese/Japanese/Korean characters take.
    pub fn new(script: &str) -> Self {
        let mut order = [CHINESE, JAPANESE, KOREAN];
        if script.chars().any(|c| matches!(c, '\u{3041}'..='\u{30ff}')) {
            order = [JAPANESE, CHINESE, KOREAN];
        } else if script.chars().any(|c| matches!(c, '\u{ac00}'..='\u{d7a3}')) {
            order = [KOREAN, CHINESE, JAPANESE];
        }
        let families = [&[TYPEWRITER][..], &order[..], &[GENERAL][..]].concat().concat();
        Self {
            db: None,
            families,
            preferred: HashMap::new(),
            matches: HashMap::new(),
            coverage: HashMap::new(),
            embedded: Vec::new(),
            missing: BTreeSet::new(),
        }
    }

    /// Without any system fonts, everything outside Courier is missing.
    #[cfg(test)]
    pub fn without_system_fonts() -> Self {
        Self { db: Some(Database::new()), ..Self::new("") }
    }

    fn find(&mut self, cluster: &str, bold: bool, italic: bool) -> Option<usize> {
        let key = (cluster.to_string(), bold, italic);
        if let Some(found) = self.matches.get(&key) {
            return *found;
        }
        let found = self.search(cluster, bold, italic);
        self.matches.insert(key, found);
        found
    }

    fn load(&mut self, bold: bool, italic: bool) -> (&Database, &[ID], &mut Coverage) {
        let db = self.db.get_or_insert_with(|| {
            let mut db = Database::new();
            db.load_system_fonts();
            #[cfg(target_os = "android")]
            db.load_fonts_dir("/system/fonts");
            db
        });
        let weight = if bold { Weight::BOLD } else { Weight::NORMAL };
        let style = if italic { Style::Italic } else { Style::Normal };
        let families = &self.families;
        let preferred = self.preferred.entry((bold, italic)).or_insert_with(|| {
            families
                .iter()
                .filter_map(|name| {
                    db.query(&Query { families: &[Family::Name(name)], weight, stretch: Stretch::Normal, style })
                })
                .collect()
        });
        (db, preferred, &mut self.coverage)
    }

    /// The first preferred font that draws all of `text`.
    fn search_preferred(&mut self, text: &str, bold: bool, italic: bool) -> Option<usize> {
        let (db, preferred, coverage) = self.load(bold, italic);
        let id = preferred.iter().copied().find(|id| draws(db, coverage, *id, text))?;
        self.embed(id)
    }

    fn search(&mut self, cluster: &str, bold: bool, italic: bool) -> Option<usize> {
        if let Some(found) = self.search_preferred(cluster, bold, italic) {
            return Some(found);
        }
        let weight = if bold { 700u16 } else { 400 };
        let (db, _, coverage) = self.load(bold, italic);
        let mut rest: Vec<_> = db
            .faces()
            .filter(|f| f.style == Style::Normal && f.stretch == Stretch::Normal)
            // Private system faces, and placeholder fonts that "cover" everything.
            .filter(|f| !f.post_script_name.starts_with('.') && !f.post_script_name.contains("LastResort"))
            .collect();
        rest.sort_by_key(|f| (f.weight.0.abs_diff(weight), f.post_script_name.clone()));
        let id = rest.into_iter().map(|f| f.id).find(|id| draws(db, coverage, *id, cluster))?;
        self.embed(id)
    }

    fn embed(&mut self, id: ID) -> Option<usize> {
        if let Some(known) = self.embedded.iter().position(|f| f.id == id) {
            return Some(known);
        }
        let db = self.db.as_ref()?;
        let info = db.face(id)?;
        let (data, index) = db.with_face_data(id, |data, index| (data.to_vec(), index))?;
        self.embedded.push(Embedded {
            id,
            name: info.post_script_name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect(),
            data,
            index,
            bold: info.weight.0 >= 600,
            italic: info.style != Style::Normal,
            remapper: GlyphRemapper::new(),
            text: BTreeMap::new(),
        });
        Some(self.embedded.len() - 1)
    }

    /// Split a laid-out line into drawable runs, resolving right-to-left text.
    pub fn runs(&mut self, text: &str, bold: bool, italic: bool) -> Vec<Run> {
        if text.chars().all(in_courier) {
            return vec![courier(text.chars())];
        }
        // One font for all Chinese/Japanese characters on a line keeps their
        // weight even; only if none has them all are they matched one by one.
        let ideographs: String = text.chars().filter(|c| is_ideographic(*c)).collect();
        let line_font =
            if ideographs.is_empty() { None } else { self.search_preferred(&ideographs, bold, italic) };

        let bidi = BidiInfo::new(text, Some(Level::ltr()));
        let Some(paragraph) = bidi.paragraphs.first() else {
            return Vec::new();
        };
        let (levels, ranges) = bidi.visual_runs(paragraph, paragraph.range.clone());
        let mut out = Vec::new();
        for range in ranges {
            let rtl = levels[range.start].is_rtl();
            let mut parts = self.split_by_font(&text[range], line_font, bold, italic);
            if rtl {
                parts.reverse();
            }
            for (font, part) in parts {
                out.push(match font {
                    Some(font) => self.shape(font, &part, rtl, bold, italic),
                    None if rtl => courier(part.chars().rev().map(mirrored)),
                    None => courier(part.chars()),
                });
            }
        }
        out
    }

    fn split_by_font(
        &mut self,
        text: &str,
        line_font: Option<usize>,
        bold: bool,
        italic: bool,
    ) -> Vec<(Option<usize>, String)> {
        // A base character and its marks must come from the same font.
        let mut clusters: Vec<String> = Vec::new();
        for c in text.chars() {
            match clusters.last_mut() {
                Some(last) if joins_previous(c) => last.push(c),
                _ => clusters.push(c.to_string()),
            }
        }
        let mut parts: Vec<(Option<usize>, String)> = Vec::new();
        for cluster in clusters {
            let (font, cluster) = if cluster.chars().all(in_courier) {
                (None, cluster)
            } else if cluster.chars().all(invisible) {
                continue;
            } else if line_font.is_some() && cluster.chars().all(is_ideographic) {
                (line_font, cluster)
            } else if let Some(font) = self.find(&cluster, bold, italic) {
                (Some(font), cluster)
            } else {
                self.missing.extend(cluster.chars().filter(|c| !in_courier(*c) && !invisible(*c)));
                (None, "?".to_string())
            };
            match parts.last_mut() {
                Some((last, text)) if *last == font => text.push_str(&cluster),
                _ => parts.push((font, cluster)),
            }
        }
        parts
    }

    fn shape(&mut self, index: usize, text: &str, rtl: bool, bold: bool, italic: bool) -> Run {
        let font = &mut self.embedded[index];
        let Some(face) = Face::from_slice(&font.data, font.index) else {
            return courier(text.chars().map(|_| '?'));
        };
        let scale = FONT_SIZE / face.units_per_em() as f32;
        let mut buffer = UnicodeBuffer::new();
        buffer.push_str(text);
        buffer.guess_segment_properties();
        buffer.set_direction(if rtl { Direction::RightToLeft } else { Direction::LeftToRight });
        let shaped = rustybuzz::shape(&face, &[], buffer);

        let mut starts: Vec<usize> = shaped.glyph_infos().iter().map(|g| g.cluster as usize).collect();
        starts.push(text.len());
        starts.sort_unstable();
        starts.dedup();

        let mut glyphs = Vec::with_capacity(shaped.len());
        let mut pen = 0.0;
        let mut last_cluster = None;
        let mut copies_cleanly = true;
        for (info, pos) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
            let id = font.remapper.remap(info.glyph_id as u16);
            // Only the first glyph of a cluster carries its text.
            if last_cluster != Some(info.cluster) {
                last_cluster = Some(info.cluster);
                let start = info.cluster as usize;
                let end = starts[starts.partition_point(|s| *s <= start)];
                let stands_for = font.text.entry(id).or_insert_with(|| text[start..end].to_string());
                copies_cleanly &= *stands_for == text[start..end];
            } else {
                copies_cleanly = false;
            }
            glyphs.push(Glyph {
                id,
                x: pen + pos.x_offset as f32 * scale,
                y: pos.y_offset as f32 * scale,
            });
            pen += pos.x_advance as f32 * scale;
        }
        Run::Embedded {
            font: index,
            glyphs,
            width: pen,
            fake_bold: bold && !font.bold,
            fake_italic: italic && !font.italic,
            actual_text: (!copies_cleanly).then(|| text.to_string()),
        }
    }

    pub fn resource_name(index: usize) -> String {
        format!("E{index}")
    }

    /// Write every used font into the PDF; returns their references in order.
    pub fn write(&self, pdf: &mut Pdf, next: &mut impl FnMut() -> Ref) -> Result<Vec<Ref>, String> {
        self.embedded.iter().enumerate().map(|(i, font)| write_font(pdf, next, i, font)).collect()
    }
}

fn courier(chars: impl Iterator<Item = char>) -> Run {
    // Latin-1 code points equal their WinAnsi bytes over this range.
    let bytes: Vec<u8> = chars.map(|c| if in_courier(c) { c as u32 as u8 } else { b'?' }).collect();
    let width = bytes.len() as f32 * COURIER_ADVANCE;
    Run::Courier { bytes, width }
}

fn write_font(pdf: &mut Pdf, next: &mut impl FnMut() -> Ref, i: usize, font: &Embedded) -> Result<Ref, String> {
    let fail = |e: String| format!("Could not embed a font in the PDF: {e}");
    let face = ttf_parser::Face::parse(&font.data, font.index).map_err(|e| fail(e.to_string()))?;
    let subset = subsetter::subset(&font.data, font.index, &font.remapper).map_err(|e| fail(e.to_string()))?;
    let cff = RawFace::parse(&subset, 0).ok().and_then(|raw| raw.table(Tag::from_bytes(b"CFF ")));

    let per_mille = |v: f32| v * 1000.0 / face.units_per_em() as f32;
    // Subsets need a unique six-letter tag.
    let base = format!("SCRPT{}+{}", (b'A' + (i % 26) as u8) as char, font.name);
    let info = SystemInfo { registry: Str(b"Adobe"), ordering: Str(b"Identity"), supplement: 0 };
    let (font_ref, cid_ref, descriptor_ref, file_ref, cmap_ref) = (next(), next(), next(), next(), next());

    pdf.type0_font(font_ref)
        .base_font(Name(base.as_bytes()))
        .encoding_predefined(Name(b"Identity-H"))
        .descendant_font(cid_ref)
        .to_unicode(cmap_ref);

    let mut cid = pdf.cid_font(cid_ref);
    cid.subtype(if cff.is_some() { CidFontType::Type0 } else { CidFontType::Type2 })
        .base_font(Name(base.as_bytes()))
        .system_info(info)
        .font_descriptor(descriptor_ref)
        .default_width(0.0);
    if cff.is_none() {
        cid.cid_to_gid_map_predefined(Name(b"Identity"));
    }
    let widths = font
        .remapper
        .remapped_gids()
        .map(|old| per_mille(face.glyph_hor_advance(GlyphId(old)).unwrap_or(0) as f32));
    cid.widths().consecutive(0, widths);
    cid.finish();

    let bbox = face.global_bounding_box();
    let mut descriptor = pdf.font_descriptor(descriptor_ref);
    descriptor
        .name(Name(base.as_bytes()))
        .flags(if font.italic { FontFlags::SYMBOLIC | FontFlags::ITALIC } else { FontFlags::SYMBOLIC })
        .bbox(Rect::new(
            per_mille(bbox.x_min as f32),
            per_mille(bbox.y_min as f32),
            per_mille(bbox.x_max as f32),
            per_mille(bbox.y_max as f32),
        ))
        .italic_angle(face.italic_angle())
        .ascent(per_mille(face.ascender() as f32))
        .descent(per_mille(face.descender() as f32))
        .cap_height(per_mille(face.capital_height().unwrap_or(face.ascender()) as f32))
        .stem_v(if font.bold { 140.0 } else { 80.0 });
    if cff.is_some() {
        descriptor.font_file3(file_ref);
    } else {
        descriptor.font_file2(file_ref);
    }
    descriptor.finish();

    let program = cff.unwrap_or(&subset);
    let packed = compress_to_vec_zlib(program, 6);
    let mut stream = pdf.stream(file_ref, &packed);
    stream.filter(Filter::FlateDecode);
    if cff.is_some() {
        stream.pair(Name(b"Subtype"), Name(b"CIDFontType0C"));
    } else {
        stream.pair(Name(b"Length1"), program.len() as i32);
    }
    stream.finish();

    let ucs = SystemInfo { registry: Str(b"Adobe"), ordering: Str(b"UCS"), supplement: 0 };
    let mut cmap = UnicodeCmap::<u16>::new(Name(b"Scripto-UCS2"), ucs);
    for (glyph, text) in &font.text {
        cmap.pair_with_multiple(*glyph, text.chars());
    }
    let packed = compress_to_vec_zlib(cmap.finish().as_slice(), 6);
    pdf.stream(cmap_ref, &packed).filter(Filter::FlateDecode);
    Ok(font_ref)
}
