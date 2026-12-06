//! Validation and deserialization for community widget files.

use serde::{Deserialize, Serialize};
use tauri::Url;

const MAX_MANIFEST_BYTES: usize = 16_384;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WidgetManifest {
    version: u32,
    pub id: String,
    name: String,
    description: String,
    display: Display,
    #[serde(skip_serializing_if = "Option::is_none")]
    link: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Display {
    Text {
        value: String,
    },
    Clock {
        #[serde(default)]
        utc: bool,
    },
    Battery,
    Cpu,
    Memory,
    Json {
        url: String,
        field: String,
        sample: String,
        refresh_seconds: u32,
    },
}

fn valid_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.chars().count() <= max && !value.chars().any(char::is_control)
}

pub(super) fn valid_id(id: &str) -> bool {
    id.len() <= 80
        && id.split_once('.').is_some()
        && id.split('.').all(|part| {
            part.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        })
}

fn valid_url(url: &str) -> bool {
    url.len() <= 2_048
        && url.starts_with("https://")
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && Url::parse(url).is_ok_and(|url| {
            url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
        })
}

impl WidgetManifest {
    pub(super) fn parse(contents: &str) -> Result<Self, String> {
        if contents.len() > MAX_MANIFEST_BYTES {
            return Err("Widget files must be 16 KiB or smaller.".into());
        }
        let manifest: Self = serde_json::from_str(contents)
            .map_err(|error| format!("Invalid widget file. {error}"))?;
        manifest.validate()?;
        Ok(manifest)
    }

    fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Arcbar supports widget manifest version 1.".into());
        }
        if !valid_id(&self.id) {
            return Err("Use a widget ID like publisher.widget with lowercase letters, numbers, and hyphens.".into());
        }
        if !valid_text(&self.name, 32) || !valid_text(&self.description, 160) {
            return Err("Provide a name up to 32 characters and a description up to 160.".into());
        }
        if self.link.as_deref().is_some_and(|link| !valid_url(link)) {
            return Err("Widget links must use HTTPS without credentials.".into());
        }
        match &self.display {
            Display::Text { value } if !valid_text(value, 48) => {
                Err("Provide widget text up to 48 characters.".into())
            }
            Display::Json {
                url,
                field,
                sample,
                refresh_seconds,
            } => {
                if !valid_url(url) {
                    return Err("Widget data URLs must use HTTPS without credentials.".into());
                }
                if !valid_text(field, 80) || !valid_text(sample, 48) {
                    return Err(
                        "Provide a JSON field up to 80 characters and a sample up to 48.".into(),
                    );
                }
                if !(15..=3_600).contains(refresh_seconds) {
                    return Err("Choose a refresh interval between 15 and 3600 seconds.".into());
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }
}

pub fn deserialize_installed<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<WidgetManifest>, D::Error> {
    let values = Vec::<serde_json::Value>::deserialize(deserializer)?;
    let mut ids = std::collections::HashSet::new();
    Ok(values
        .into_iter()
        .filter_map(|value| serde_json::from_value::<WidgetManifest>(value).ok())
        .filter(|widget| widget.validate().is_ok() && ids.insert(widget.id.clone()))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn example() -> serde_json::Value {
        serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../widgets/examples/utc-clock.json"))).unwrap()
    }

    #[test]
    fn rejects_builtin_ids_and_unsupported_manifest_fields() {
        let mut input = example();
        input["id"] = json!("clock");
        assert!(WidgetManifest::parse(&input.to_string()).is_err());
        input["id"] = json!("example.utc-clock");
        input["display"]["script"] = json!("unused");
        assert!(WidgetManifest::parse(&input.to_string()).is_err());
    }

    #[test]
    fn accepts_valid_json_source_and_rejects_bad_url_or_interval() {
        let mut input = example();
        input["display"] = json!({
            "type": "json",
            "url": "https://example.com/widget.json",
            "field": "status",
            "sample": "Operational",
            "refreshSeconds": 60
        });
        assert!(WidgetManifest::parse(&input.to_string()).is_ok());
        input["display"]["refreshSeconds"] = json!(1);
        assert!(WidgetManifest::parse(&input.to_string()).is_err());
        input["display"]["refreshSeconds"] = json!(60);
        input["display"]["url"] = json!("https://user:secret@example.com/widget.json");
        assert!(WidgetManifest::parse(&input.to_string()).is_err());
        input["display"]["url"] = json!("file:///widget.json");
        assert!(WidgetManifest::parse(&input.to_string()).is_err());
    }
}
