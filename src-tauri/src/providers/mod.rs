use reqwest::Client;
use std::time::Duration;

pub mod openai;
pub mod image;
pub mod elevenlabs;
pub mod runway;
pub mod replicate;
pub mod heygen;
pub mod translate;
pub mod suno;
pub mod subtitle_remove;

pub fn create_http_client() -> Client {
    reqwest::ClientBuilder::new()
        .timeout(Duration::from_secs(120))
        .connect_timeout(Duration::from_secs(10))
        .pool_max_idle_per_host(5)
        .tcp_nodelay(true)
        .user_agent("AI-Creator/0.1.0")
        .build()
        .expect("Failed to create HTTP client")
}
