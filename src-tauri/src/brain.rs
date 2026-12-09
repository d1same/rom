//! Local Second Brain folder memory (`AGENTS.md`, `_context/`, read-only `_raw/`, `_research/`, `projects/`).
//!
//! Security & trust-boundary invariants:
//! - `_raw/` is STRICTLY READ-ONLY in Rust (Rom may read & cite, never write or delete).
//! - All writes are confined strictly inside `_research/` or `projects/` under the configured root.
//! - Path traversal (`..`) and absolute path escapes are blocked before touching the filesystem.

use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondBrainStatus {
    pub enabled: bool,
    pub root_path: String,
    pub initialized: bool,
    pub has_agents_md: bool,
    pub context_files: usize,
    pub raw_files: usize,
    pub research_files: usize,
    pub project_files: usize,
}

fn count_markdown_files(dir: &Path) -> usize {
    let Ok(rd) = fs::read_dir(dir) else {
        return 0;
    };
    rd.flatten()
        .filter(|e| {
            let p = e.path();
            p.is_file()
                && p.extension()
                    .and_then(|s| s.to_str())
                    .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "txt"))
                    .unwrap_or(false)
        })
        .count()
}

pub fn inspect_second_brain(root_str: &str, enabled: bool) -> SecondBrainStatus {
    let root = PathBuf::from(root_str.trim());
    let has_agents = root.join("AGENTS.md").is_file();
    let initialized = root.is_dir() && (has_agents || root.join("_context").is_dir());

    SecondBrainStatus {
        enabled,
        root_path: root_str.trim().to_string(),
        initialized,
        has_agents_md: has_agents,
        context_files: count_markdown_files(&root.join("_context")),
        raw_files: count_markdown_files(&root.join("_raw")),
        research_files: count_markdown_files(&root.join("_research")),
        project_files: count_markdown_files(&root.join("projects")),
    }
}

/// Scaffolds the structured Second Brain folder tree without overwriting any existing user files.
pub fn init_second_brain(root_str: &str) -> Result<SecondBrainStatus, String> {
    let trimmed = root_str.trim();
    if trimmed.is_empty() {
        return Err("Second Brain folder path cannot be empty.".to_string());
    }
    let root = PathBuf::from(trimmed);
    crate::policy::validate_safe_user_file_path(&root)?;
    if root.exists() && !root.is_dir() {
        return Err("Second Brain path must be a folder, not a file.".to_string());
    }
    for sub in ["_context", "_raw", "_research", "projects"] {
        fs::create_dir_all(root.join(sub))
            .map_err(|e| format!("Failed creating Second Brain subfolder `{}`: {}", sub, e))?;
    }

    let agents_path = root.join("AGENTS.md");
    if !agents_path.exists() {
        let _ = fs::write(
            &agents_path,
            "# Rom Second Brain Rules\n\n\
             - Read `_context/index.md` first to ground every answer in my workflow.\n\
             - Cite notes in `_raw/`, NEVER edit or overwrite anything inside `_raw/`.\n\
             - Save summaries, web research, and guides into `_research/`.\n\
             - Keep answers concise, practical, and action-oriented.\n",
        );
    }

    let context_idx = root.join("_context").join("index.md");
    if !context_idx.exists() {
        let _ = fs::write(
            &context_idx,
            "# Personal & Work Context\n\n\
             - **Role:** Systems Administrator / Daily Productivity\n\
             - **Primary Tools:** Classic Outlook, Microsoft Teams, HaloPSA, PowerShell\n\
             - **Preferences:** Short bullet summaries, commands ready to copy, proactive next steps.\n",
        );
    }

    let raw_readme = root.join("_raw").join("README.md");
    if !raw_readme.exists() {
        let _ = fs::write(
            &raw_readme,
            "# Read-Only Raw Archive (`_raw/`)\n\n\
             Drop reference docs, runbooks, meeting exports, or notes here.\n\
             Rom enforces a hard-coded read-only lock on `_raw/` so it can cite these files but never modify them.\n",
        );
    }

    let proj_idx = root.join("projects").join("index.md");
    if !proj_idx.exists() {
        let _ = fs::write(
            &proj_idx,
            "# Active Projects\n\n\
             - Track active IT migrations, personal tasks, and ongoing checklists here.\n",
        );
    }

    Ok(inspect_second_brain(trimmed, true))
}

fn sanitize_slug(title: &str) -> String {
    let mut slug: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else if c == ' ' || c == '-' || c == '_' {
                '-'
            } else {
                '\0'
            }
        })
        .filter(|&c| c != '\0')
        .collect();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        "rom-note".to_string()
    } else {
        slug.chars().take(48).collect()
    }
}

/// Validates and saves a markdown note strictly inside `_research/` or `projects/`.
/// Hard-blocks `_raw/` (read-only invariant) and any path traversal escape.
pub fn save_second_brain_note(
    root_str: &str,
    folder: &str,
    title: &str,
    body: &str,
) -> Result<String, String> {
    let clean_folder = folder.trim().trim_matches('/').trim_matches('\\');
    if clean_folder.eq_ignore_ascii_case("_raw")
        || clean_folder.to_ascii_lowercase().starts_with("_raw/")
        || clean_folder.to_ascii_lowercase().starts_with("_raw\\")
    {
        return Err("Blocked by Rom safety policy: `_raw/` is strictly read-only.".to_string());
    }
    if clean_folder != "_research" && clean_folder != "projects" {
        return Err(
            "Notes can only be saved to `_research` or `projects` inside your Second Brain."
                .to_string(),
        );
    }

    // Reject path traversal components
    let rel_folder = Path::new(clean_folder);
    for comp in rel_folder.components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err("Invalid folder path.".to_string());
        }
    }

    let root = PathBuf::from(root_str.trim());
    if !root.is_dir() {
        init_second_brain(root_str)?;
    }

    let target_dir = root.join(clean_folder);
    fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    let date_prefix = Local::now().format("%Y-%m-%d").to_string();
    let base_slug = sanitize_slug(title);
    let mut target_file = target_dir.join(format!("{}-{}.md", date_prefix, base_slug));
    // Avoid overwriting an existing same-day note or following a planted symlink
    let mut suffix = 2u32;
    while target_file.exists() || fs::symlink_metadata(&target_file).is_ok() {
        if let Ok(meta) = fs::symlink_metadata(&target_file) {
            if meta.file_type().is_symlink() {
                return Err("Blocked: refused to write through a symlink in Second Brain.".to_string());
            }
        }
        target_file = target_dir.join(format!("{}-{}-{}.md", date_prefix, base_slug, suffix));
        suffix += 1;
        if suffix > 999 {
            return Err("Too many colliding note filenames for today.".to_string());
        }
    }

    // Final canonical parent check so symlinks cannot escape root
    let canon_root = fs::canonicalize(&root).map_err(|e| e.to_string())?;
    let canon_dir = fs::canonicalize(&target_dir).map_err(|e| e.to_string())?;
    if !canon_dir.starts_with(&canon_root) {
        return Err("Blocked: target directory escapes Second Brain root.".to_string());
    }

    let content = format!(
        "# {}\n\n*Saved by Rom on {}*\n\n{}\n",
        title.trim(),
        Local::now().format("%Y-%m-%d %H:%M"),
        body.trim()
    );
    fs::write(&target_file, content).map_err(|e| e.to_string())?;
    Ok(target_file.to_string_lossy().to_string())
}

fn read_bounded_utf8(path: &Path, max_bytes: u64) -> Option<String> {
    use std::io::Read;
    let file = fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    file.take(max_bytes).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn read_capped(path: &Path, max_chars: usize) -> Option<String> {
    let text = read_bounded_utf8(path, 32 * 1024)?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(max_chars).collect())
}

/// Builds a concise Second Brain grounding block (`AGENTS.md` + `_context/index.md` +
/// top keyword-matched note snippets from `_raw/`, `_research/`, `projects/`) for local AI prompts.
pub fn build_second_brain_context(root_str: &str, query: &str) -> String {
    let root = PathBuf::from(root_str.trim());
    if !root.is_dir() {
        return String::new();
    }

    let mut sections: Vec<String> = Vec::new();
    if let Some(agents) = read_capped(&root.join("AGENTS.md"), 600) {
        sections.push(format!("[Second Brain AGENTS.md]\n{}", agents));
    }
    if let Some(ctx) = read_capped(&root.join("_context").join("index.md"), 700) {
        sections.push(format!("[Second Brain _context/index.md]\n{}", ctx));
    }

    // Lightweight keyword match across `_raw`, `_research`, and `projects`
    let keywords: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .map(|w| w.to_ascii_lowercase())
        .filter(|w| w.len() >= 4)
        .take(6)
        .collect();

    if !keywords.is_empty() {
        let mut matches: Vec<(usize, String, String)> = Vec::new();
        for sub in ["_raw", "_research", "projects"] {
            let dir = root.join(sub);
            let Ok(rd) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in rd.flatten().take(30) {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let ext = p
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if ext != "md" && ext != "txt" {
                    continue;
                }
                let Some(content) = read_bounded_utf8(&p, 64 * 1024) else {
                    continue;
                };
                let lower = content.to_ascii_lowercase();
                let score = keywords.iter().filter(|k| lower.contains(k.as_str())).count();
                if score > 0 {
                    let rel = format!(
                        "{}/{}",
                        sub,
                        p.file_name().and_then(|s| s.to_str()).unwrap_or("note.md")
                    );
                    let snippet: String = content.trim().chars().take(420).collect();
                    matches.push((score, rel, snippet));
                }
            }
        }
        matches.sort_by_key(|a| std::cmp::Reverse(a.0));
        for (_score, rel, snippet) in matches.into_iter().take(2) {
            sections.push(format!("[Second Brain Note: {}]\n{}", rel, snippet));
        }
    }

    sections.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_writes_to_raw_folder() {
        let tmp = std::env::temp_dir().join("rom_brain_test_raw");
        let _ = fs::remove_dir_all(&tmp);
        let root = tmp.to_string_lossy().to_string();
        let res = save_second_brain_note(&root, "_raw", "secret", "nope");
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("read-only"));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn blocks_path_traversal_escape() {
        let tmp = std::env::temp_dir().join("rom_brain_test_escape");
        let _ = fs::remove_dir_all(&tmp);
        let root = tmp.to_string_lossy().to_string();
        let res = save_second_brain_note(&root, "../outside", "evil", "nope");
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn initializes_and_saves_research_note() {
        let tmp = std::env::temp_dir().join("rom_brain_test_ok");
        let _ = fs::remove_dir_all(&tmp);
        let root = tmp.to_string_lossy().to_string();
        let status = init_second_brain(&root).expect("init brain");
        assert!(status.initialized);
        assert!(status.has_agents_md);
        let saved = save_second_brain_note(&root, "_research", "DNS Fix", "Flush DNS cache.")
            .expect("save research");
        assert!(Path::new(&saved).is_file());
        let ctx = build_second_brain_context(&root, "flush dns");
        assert!(ctx.contains("AGENTS.md"));
        assert!(ctx.contains("Flush DNS cache."));
        let _ = fs::remove_dir_all(&tmp);
    }
}
