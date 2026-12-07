#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "console")]
fn main() {
    if let Err(error) = caption_finder_lib::run_worker() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
