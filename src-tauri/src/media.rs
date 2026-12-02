//! Turns files the user attaches (picker, drag-and-drop) into prompt material:
//! images → base64 ImageContent, videos → path + sampled frames (ffmpeg), small text files →
//! inline content, anything else → a path reference the agent can open with its tools.

use std::fs;
use std::path::Path;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Serialize;

use crate::rpc::run_capture;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_TEXT_BYTES: u64 = 256 * 1024;
const TEXT_INLINE_CHARS: usize = 200_000;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub mime_type: String,
    pub data: String,
    pub at_seconds: f64,
}

#[derive(Serialize, Debug)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Attachment {
    Image {
        name: String,
        path: String,
        size: u64,
        mime_type: String,
        data: String,
    },
    Video {
        name: String,
        path: String,
        size: u64,
        duration_seconds: Option<f64>,
        frames: Vec<Frame>,
        note: Option<String>,
    },
    Audio {
        name: String,
        path: String,
        size: u64,
    },
    Text {
        name: String,
        path: String,
        size: u64,
        content: String,
        truncated: bool,
        language: String,
    },
    File {
        name: String,
        path: String,
        size: u64,
        note: Option<String>,
    },
}

pub fn image_mime(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    })
}

fn is_video(ext: &str) -> bool {
    matches!(
        ext,
        "mp4" | "mov" | "webm" | "mkv" | "avi" | "m4v" | "wmv" | "flv"
    )
}

fn is_audio(ext: &str) -> bool {
    matches!(ext, "mp3" | "wav" | "ogg" | "flac" | "m4a" | "aac" | "opus")
}

pub fn prepare(path_str: &str, video_frames: u32) -> Result<Attachment, String> {
    let path = Path::new(path_str);
    let meta = fs::metadata(path).map_err(|e| format!("{path_str}: {e}"))?;
    if meta.is_dir() {
        return Ok(Attachment::File {
            name: file_name(path),
            path: path_str.to_owned(),
            size: 0,
            note: Some("folder".into()),
        });
    }
    let size = meta.len();
    let name = file_name(path);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if let Some(mime) = image_mime(&ext) {
        if size <= MAX_IMAGE_BYTES {
            let bytes = fs::read(path).map_err(|e| e.to_string())?;
            return Ok(Attachment::Image {
                name,
                path: path_str.to_owned(),
                size,
                mime_type: mime.to_owned(),
                data: STANDARD.encode(bytes),
            });
        }
        return Ok(Attachment::File {
            name,
            path: path_str.to_owned(),
            size,
            note: Some("image larger than 20 MB, attached as a path".into()),
        });
    }

    if is_video(&ext) {
        return Ok(video(path_str, name, size, video_frames));
    }
    if is_audio(&ext) {
        return Ok(Attachment::Audio {
            name,
            path: path_str.to_owned(),
            size,
        });
    }

    if size <= MAX_TEXT_BYTES {
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        if !bytes.contains(&0) {
            if let Ok(text) = String::from_utf8(bytes) {
                let truncated = text.chars().count() > TEXT_INLINE_CHARS;
                let content = if truncated {
                    text.chars().take(TEXT_INLINE_CHARS).collect()
                } else {
                    text
                };
                return Ok(Attachment::Text {
                    name,
                    path: path_str.to_owned(),
                    size,
                    content,
                    truncated,
                    language: ext,
                });
            }
        }
    }

    Ok(Attachment::File {
        name,
        path: path_str.to_owned(),
        size,
        note: None,
    })
}

fn video(path_str: &str, name: String, size: u64, frame_count: u32) -> Attachment {
    let mut note = None;
    let mut frames = Vec::new();
    let duration = probe_duration(path_str);
    if frame_count > 0 {
        match duration {
            Some(d) if d > 0.0 => {
                let n = frame_count.min(24);
                for i in 0..n {
                    let at = d * (i as f64 + 0.5) / n as f64;
                    if let Some(jpeg) = grab_frame(path_str, at) {
                        frames.push(Frame {
                            mime_type: "image/jpeg".into(),
                            data: STANDARD.encode(jpeg),
                            at_seconds: (at * 10.0).round() / 10.0,
                        });
                    }
                }
                if frames.is_empty() {
                    note = Some("ffmpeg could not extract frames; attached as a path".into());
                }
            }
            _ => {
                note = Some(
                    "Install ffmpeg (on PATH) to send sampled frames; attached as a path".into(),
                );
            }
        }
    }
    Attachment::Video {
        name,
        path: path_str.to_owned(),
        size,
        duration_seconds: duration,
        frames,
        note,
    }
}

fn probe_duration(path: &str) -> Option<f64> {
    let args: Vec<String> = [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let out = run_capture("ffprobe", &args, Duration::from_secs(15))?;
    String::from_utf8_lossy(&out).trim().parse::<f64>().ok()
}

fn grab_frame(path: &str, at: f64) -> Option<Vec<u8>> {
    let args: Vec<String> = [
        "-v",
        "error",
        "-ss",
        &format!("{at:.2}"),
        "-i",
        path,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(1280,iw)':-2",
        "-q:v",
        "4",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    run_capture("ffmpeg", &args, Duration::from_secs(20)).filter(|b| b.len() > 100)
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_text_and_binary() {
        let dir = std::env::temp_dir().join(format!("pi-app-media-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let txt = dir.join("notes.md");
        fs::write(&txt, "# hi\n").unwrap();
        let bin = dir.join("blob.bin");
        fs::write(&bin, [0u8, 1, 2, 3]).unwrap();
        let png = dir.join("pic.png");
        fs::write(&png, [137u8, 80, 78, 71]).unwrap();

        assert!(matches!(
            prepare(txt.to_str().unwrap(), 0).unwrap(),
            Attachment::Text { .. }
        ));
        assert!(matches!(
            prepare(bin.to_str().unwrap(), 0).unwrap(),
            Attachment::File { .. }
        ));
        match prepare(png.to_str().unwrap(), 0).unwrap() {
            Attachment::Image {
                mime_type, data, ..
            } => {
                assert_eq!(mime_type, "image/png");
                assert_eq!(data, "iVBORw==");
            }
            other => panic!("expected image, got {other:?}"),
        }
        let json = serde_json::to_value(prepare(txt.to_str().unwrap(), 0).unwrap()).unwrap();
        assert_eq!(json["kind"], "text");
        assert!(json.get("content").is_some());
        fs::remove_dir_all(&dir).ok();
    }
}
