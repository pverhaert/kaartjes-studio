use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rand::RngExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::{AppError, AppResult};
use crate::models::{ImageResolution, PublicSettings, ThemeMode, UpdateSettingsInput};

const SETTINGS_FILE_NAME: &str = "app_settings.json";
const SECRET_KEY_FILE_NAME: &str = "app_secret.key";
const SETTINGS_VERSION: u32 = 1;
const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;
const SALT_LEN: usize = 32;

/// Wrapper for the raw Gemini API key.
/// Always masks its value in `Debug`/`Display` and zeroes memory on drop.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SecretApiKey {
    value: String,
    #[zeroize(skip)]
    last_four: String,
}

impl SecretApiKey {
    pub fn new(raw: impl Into<String>) -> AppResult<Self> {
        let trimmed = raw.into().trim().to_string();
        if trimmed.len() < 8 {
            return Err(AppError::validation_error(
                "De API-key lijkt te kort. Controleer of je de volledige Gemini API-key hebt geplakt.",
            ));
        }
        if trimmed.chars().any(char::is_whitespace) {
            return Err(AppError::validation_error(
                "De API-key mag geen spaties of regeleinden bevatten.",
            ));
        }
        let last_four = compute_last_four(&trimmed);
        Ok(Self {
            value: trimmed,
            last_four,
        })
    }

    pub fn expose(&self) -> &str {
        &self.value
    }

    pub fn last_four(&self) -> &str {
        &self.last_four
    }
}

impl fmt::Debug for SecretApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SecretApiKey(***{})", self.last_four)
    }
}

impl fmt::Display for SecretApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SecretApiKey(***{})", self.last_four)
    }
}

fn compute_last_four(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 4 {
        "****".to_string()
    } else {
        chars[chars.len() - 4..].iter().collect()
    }
}

/// Replaces any occurrence of the raw API key (and URL-encoded variants) with `[REDACTED]`.
pub fn redact_secret(text: &str, secret: &str) -> String {
    if secret.is_empty() {
        return text.to_string();
    }
    let mut out = text.replace(secret, "[REDACTED]");
    // Defensive check in case an error string echoed a stripped or URL-safe form.
    let trimmed = secret.trim();
    if !trimmed.is_empty() && trimmed != secret {
        out = out.replace(trimmed, "[REDACTED]");
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiKeyCipher {
    algorithm: String,
    nonce_b64: String,
    ciphertext_b64: String,
    salt_b64: String,
    last_four: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettingsFile {
    version: u32,
    data_directory: Option<String>,
    #[serde(default)]
    theme: ThemeMode,
    #[serde(default)]
    accent_color: Option<String>,
    default_chat_model: Option<String>,
    default_image_model: Option<String>,
    #[serde(default)]
    default_resolution: ImageResolution,
    #[serde(default)]
    show_all_models_default: bool,
    api_key_cipher: Option<ApiKeyCipher>,
}

impl Default for AppSettingsFile {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            data_directory: None,
            theme: ThemeMode::Light,
            accent_color: None,
            default_chat_model: None,
            default_image_model: None,
            default_resolution: ImageResolution::R1k,
            show_all_models_default: false,
            api_key_cipher: None,
        }
    }
}

/// App-scoped encrypted settings store living inside `app_config_dir()`.
/// Never uses Windows Credential Manager / OS keyring.
#[derive(Debug, Clone)]
pub struct SettingsStore {
    config_dir: PathBuf,
    default_data_dir: PathBuf,
}

impl SettingsStore {
    pub fn open(config_dir: PathBuf, default_data_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&config_dir).map_err(|e| {
            AppError::security_error(format!(
                "Kan configuratiemap niet aanmaken ({}): {e}",
                config_dir.display()
            ))
        })?;
        Ok(Self {
            config_dir,
            default_data_dir,
        })
    }

    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    pub fn default_data_dir(&self) -> &Path {
        &self.default_data_dir
    }

    fn settings_path(&self) -> PathBuf {
        self.config_dir.join(SETTINGS_FILE_NAME)
    }

    fn secret_key_path(&self) -> PathBuf {
        self.config_dir.join(SECRET_KEY_FILE_NAME)
    }

    fn read_settings_file(&self) -> AppResult<AppSettingsFile> {
        let path = self.settings_path();
        if !path.exists() {
            return Ok(AppSettingsFile::default());
        }
        let raw = fs::read_to_string(&path)
            .map_err(|e| AppError::security_error(format!("Lezen van instellingen mislukt: {e}")))?;
        let parsed: AppSettingsFile = serde_json::from_str(&raw).map_err(|e| {
            AppError::security_error(format!("Ongeldig formaat in app_settings.json: {e}"))
        })?;
        Ok(parsed)
    }

    fn write_settings_file(&self, settings: &AppSettingsFile) -> AppResult<()> {
        let json = serde_json::to_vec_pretty(settings).map_err(|e| {
            AppError::security_error(format!("Serialiseren van instellingen mislukt: {e}"))
        })?;
        atomic_write_config(&self.settings_path(), &json)
    }

    fn load_or_create_device_seed(&self) -> AppResult<ZeroizeBytes32> {
        let path = self.secret_key_path();
        if path.exists() {
            let bytes = fs::read(&path).map_err(|e| {
                AppError::security_error(format!("Kan app-sleutelbestand niet lezen: {e}"))
            })?;
            if bytes.len() == KEY_LEN {
                let mut key = [0u8; KEY_LEN];
                key.copy_from_slice(&bytes);
                return Ok(ZeroizeBytes32(key));
            }
            // Corrupted length: fail loudly instead of silently losing an existing encrypted key.
            return Err(AppError::security_error(
                "Het lokale app-sleutelbestand (app_secret.key) is beschadigd.",
            ));
        }

        let mut seed = [0u8; KEY_LEN];
        rand::rng().fill(&mut seed);
        atomic_write_config(&path, &seed)?;
        Ok(ZeroizeBytes32(seed))
    }

    pub fn effective_data_dir(&self) -> AppResult<PathBuf> {
        let settings = self.read_settings_file()?;
        Ok(match settings.data_directory {
            Some(ref custom) if !custom.trim().is_empty() => PathBuf::from(custom),
            _ => self.default_data_dir.clone(),
        })
    }

    pub fn is_default_data_dir(&self) -> AppResult<bool> {
        let settings = self.read_settings_file()?;
        Ok(settings
            .data_directory
            .as_deref()
            .map(str::trim)
            .is_none_or(str::is_empty))
    }

    pub fn load_public_settings(
        &self,
        models_last_fetched_at: Option<String>,
    ) -> AppResult<PublicSettings> {
        let settings = self.read_settings_file()?;
        let (is_default, data_dir) = match settings.data_directory {
            Some(ref custom) if !custom.trim().is_empty() => (
                false,
                crate::storage::clean_display_path(Path::new(custom)),
            ),
            _ => (true, crate::storage::clean_display_path(&self.default_data_dir)),
        };

        let (has_api_key, api_key_last_four) = match settings.api_key_cipher {
            Some(cipher) => (true, Some(cipher.last_four)),
            None => (false, None),
        };

        Ok(PublicSettings {
            has_api_key,
            api_key_last_four,
            data_directory: data_dir,
            is_default_data_directory: is_default,
            theme: settings.theme,
            accent_color: settings.accent_color,
            default_chat_model: settings.default_chat_model,
            default_image_model: settings.default_image_model,
            default_resolution: settings.default_resolution,
            models_last_fetched_at,
            show_all_models_default: settings.show_all_models_default,
        })
    }

    pub fn save_api_key(&self, raw_key: &str) -> AppResult<()> {
        let secret = SecretApiKey::new(raw_key)?;
        let seed = self.load_or_create_device_seed()?;

        let mut salt = [0u8; SALT_LEN];
        let mut nonce_bytes = [0u8; NONCE_LEN];
        rand::rng().fill(&mut salt);
        rand::rng().fill(&mut nonce_bytes);

        let derived_key = derive_encryption_key(&seed.0, &salt);
        let cipher = Aes256Gcm::new_from_slice(&derived_key.0)
            .map_err(|e| AppError::security_error(format!("Encryptie-initialisatie mislukt: {e}")))?;
        let nonce = Nonce::from(nonce_bytes);

        let ciphertext = cipher
            .encrypt(&nonce, secret.expose().as_bytes())
            .map_err(|_| AppError::security_error("Versleutelen van API-key is mislukt."))?;

        let mut settings = self.read_settings_file()?;
        settings.version = SETTINGS_VERSION;
        settings.api_key_cipher = Some(ApiKeyCipher {
            algorithm: "AES-256-GCM".to_string(),
            nonce_b64: BASE64.encode(nonce_bytes),
            ciphertext_b64: BASE64.encode(ciphertext),
            salt_b64: BASE64.encode(salt),
            last_four: secret.last_four().to_string(),
        });

        self.write_settings_file(&settings)
    }

    pub fn clear_api_key(&self) -> AppResult<()> {
        let mut settings = self.read_settings_file()?;
        settings.api_key_cipher = None;
        self.write_settings_file(&settings)
    }

    pub fn load_api_key(&self) -> AppResult<Option<SecretApiKey>> {
        let settings = self.read_settings_file()?;
        let Some(cipher_data) = settings.api_key_cipher else {
            return Ok(None);
        };

        if cipher_data.algorithm != "AES-256-GCM" {
            return Err(AppError::security_error(
                "Niet-ondersteund versleutelingsalgoritme in app_settings.json.",
            ));
        }

        let seed = self.load_or_create_device_seed()?;
        let salt = BASE64
            .decode(&cipher_data.salt_b64)
            .map_err(|_| AppError::security_error("Ongeldige salt in app_settings.json."))?;
        let nonce_bytes = BASE64
            .decode(&cipher_data.nonce_b64)
            .map_err(|_| AppError::security_error("Ongeldige nonce in app_settings.json."))?;
        let ciphertext = BASE64
            .decode(&cipher_data.ciphertext_b64)
            .map_err(|_| AppError::security_error("Ongeldige ciphertext in app_settings.json."))?;

        let nonce_arr: [u8; NONCE_LEN] = nonce_bytes.try_into().map_err(|_| {
            AppError::security_error("Ongeldige nonce-lengte in app_settings.json.")
        })?;

        let derived_key = derive_encryption_key(&seed.0, &salt);
        let cipher = Aes256Gcm::new_from_slice(&derived_key.0)
            .map_err(|e| AppError::security_error(format!("Decryptie-initialisatie mislukt: {e}")))?;
        let nonce = Nonce::from(nonce_arr);

        let mut plaintext = cipher.decrypt(&nonce, ciphertext.as_ref()).map_err(|_| {
            AppError::security_error(
                "De opgeslagen API-key kon niet worden ontsleuteld. Sla de sleutel opnieuw op in Instellingen.",
            )
        })?;

        let raw = String::from_utf8(std::mem::take(&mut plaintext)).map_err(|_| {
            AppError::security_error("De ontsleutelde API-key bevat ongeldige tekens.")
        })?;

        let secret = SecretApiKey::new(raw)?;
        Ok(Some(secret))
    }

    pub fn update_preferences(&self, input: &UpdateSettingsInput) -> AppResult<()> {
        let mut settings = self.read_settings_file()?;
        if let Some(theme) = input.theme {
            settings.theme = theme;
        }
        if let Some(ref color) = input.accent_color {
            settings.accent_color = color
                .as_ref()
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty());
        }
        if let Some(ref model) = input.default_chat_model {
            settings.default_chat_model = model
                .as_ref()
                .map(|m| m.trim().to_string())
                .filter(|m| !m.is_empty());
        }
        if let Some(ref model) = input.default_image_model {
            settings.default_image_model = model
                .as_ref()
                .map(|m| m.trim().to_string())
                .filter(|m| !m.is_empty());
        }
        if let Some(res) = input.default_resolution {
            settings.default_resolution = res;
        }
        if let Some(show_all) = input.show_all_models_default {
            settings.show_all_models_default = show_all;
        }
        self.write_settings_file(&settings)
    }

    pub fn set_data_directory(&self, path: Option<PathBuf>) -> AppResult<()> {
        let mut settings = self.read_settings_file()?;
        settings.data_directory = path.map(|p| crate::storage::clean_display_path(&p));
        self.write_settings_file(&settings)
    }
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct ZeroizeBytes32([u8; KEY_LEN]);

/// Derives a 256-bit key using domain-separated SHA-256 over the app secret seed and per-save salt.
fn derive_encryption_key(seed: &[u8; KEY_LEN], salt: &[u8]) -> ZeroizeBytes32 {
    let mut hasher = Sha256::new();
    hasher.update(b"kaartjes-studio-api-key-v1");
    hasher.update(seed);
    hasher.update(salt);
    let digest = hasher.finalize();
    let mut out = [0u8; KEY_LEN];
    out.copy_from_slice(&digest);
    ZeroizeBytes32(out)
}

fn atomic_write_config(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path.parent().ok_or_else(|| {
        AppError::security_error("Kan bovenliggende map van instellingenbestand niet bepalen.")
    })?;
    fs::create_dir_all(parent)
        .map_err(|e| AppError::security_error(format!("Kan map niet aanmaken: {e}")))?;

    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("settings"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    fs::write(&tmp_path, bytes)
        .map_err(|e| AppError::security_error(format!("Tijdelijk schrijven mislukt: {e}")))?;

    // On Windows, `fs::rename` replaces existing files in Rust stdlib (>=1.x uses MoveFileExW with REPLACE_EXISTING)
    // and we still clean up the temp file on failure.
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::security_error(format!(
            "Atomair opslaan van instellingen mislukt: {err}"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kaartjes-sec-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn encryption_round_trip_and_clear() {
        let dir = temp_test_dir("roundtrip");
        let default_data = dir.join("data");
        let store = SettingsStore::open(dir.clone(), default_data).unwrap();

        let fake_key = "AIzaSyTestFakeKey1234567890ABCD";
        store.save_api_key(fake_key).unwrap();

        // Raw key must NEVER appear on disk in plaintext.
        let disk_json = fs::read_to_string(dir.join(SETTINGS_FILE_NAME)).unwrap();
        assert!(!disk_json.contains(fake_key));
        assert!(disk_json.contains("AES-256-GCM"));
        assert!(disk_json.contains("ABCD"));

        let public = store.load_public_settings(None).unwrap();
        assert!(public.has_api_key);
        assert_eq!(public.api_key_last_four.as_deref(), Some("ABCD"));

        let loaded = store.load_api_key().unwrap().unwrap();
        assert_eq!(loaded.expose(), fake_key);
        assert_eq!(loaded.last_four(), "ABCD");

        // Debug & Display must redact.
        assert!(!format!("{loaded:?}").contains(fake_key));
        assert!(!format!("{loaded}").contains(fake_key));
        assert_eq!(format!("{loaded}"), "SecretApiKey(***ABCD)");

        store.clear_api_key().unwrap();
        assert!(store.load_api_key().unwrap().is_none());
        let public_after = store.load_public_settings(None).unwrap();
        assert!(!public_after.has_api_key);
        assert_eq!(public_after.api_key_last_four, None);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn redact_secret_masks_all_occurrences() {
        let key = "AIzaSySuperSecret9999";
        let msg = format!("Error calling API with {key} and again {key}");
        let redacted = redact_secret(&msg, key);
        assert!(!redacted.contains(key));
        assert_eq!(
            redacted,
            "Error calling API with [REDACTED] and again [REDACTED]"
        );
    }

    #[test]
    fn rejects_invalid_key_shapes() {
        assert!(SecretApiKey::new("short").is_err());
        assert!(SecretApiKey::new("AIza has spaces").is_err());
    }

    #[test]
    fn preferences_and_data_dir_persist() {
        let dir = temp_test_dir("prefs");
        let default_data = dir.join("default-data");
        let store = SettingsStore::open(dir.clone(), default_data.clone()).unwrap();

        store
            .update_preferences(&UpdateSettingsInput {
                theme: Some(ThemeMode::Dark),
                accent_color: None,
                default_chat_model: Some(Some("models/gemini-2.5-flash".to_string())),
                default_image_model: Some(Some("models/nano-banana".to_string())),
                default_resolution: Some(ImageResolution::R2k),
                show_all_models_default: Some(true),
            })
            .unwrap();

        let custom = dir.join("portable-data");
        store.set_data_directory(Some(custom.clone())).unwrap();
        assert_eq!(store.effective_data_dir().unwrap(), custom);
        assert!(!store.is_default_data_dir().unwrap());

        let public = store
            .load_public_settings(Some("2026-12-21T08:00:00Z".to_string()))
            .unwrap();
        assert_eq!(public.theme, ThemeMode::Dark);
        assert_eq!(
            public.default_chat_model.as_deref(),
            Some("models/gemini-2.5-flash")
        );
        assert_eq!(public.default_resolution, ImageResolution::R2k);
        assert!(public.show_all_models_default);
        assert_eq!(
            public.models_last_fetched_at.as_deref(),
            Some("2026-12-21T08:00:00Z")
        );

        // Reset chat model to explicit null
        store
            .update_preferences(&UpdateSettingsInput {
                default_chat_model: Some(None),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(
            store.load_public_settings(None).unwrap().default_chat_model,
            None
        );

        let _ = fs::remove_dir_all(dir);
    }
}
