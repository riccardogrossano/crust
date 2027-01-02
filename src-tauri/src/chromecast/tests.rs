use super::*;

fn poll(state: PlayerState, reason: Option<IdleReason>) -> Result<Option<bool>, String> {
    let entry = StatusEntry {
        media_session_id: 1,
        media: None,
        playback_rate: 1.0,
        player_state: state,
        current_item_id: None,
        loading_item_id: None,
        preloaded_item_id: None,
        idle_reason: reason,
        extended_status: None,
        current_time: None,
        supported_media_commands: 0,
    };
    Ok(playback(Some(entry), Volume::from(0.5))?.map(|p| p.finished))
}

#[test]
fn recognizes_a_speed_the_tv_ignores() {
    assert!(is_applied(1.5, 1.46));
    assert!(is_applied(0.75, 0.8));
    assert!(!is_applied(1.25, 1.02));
    assert!(!is_applied(0.5, 1.0));
    // Stuck.
    assert!(!is_applied(0.5, 0.0));
}

#[test]
fn only_a_completed_media_counts_as_finished() {
    assert_eq!(poll(PlayerState::Playing, None), Ok(Some(false)));
    assert_eq!(
        poll(PlayerState::Idle, Some(IdleReason::Finished)),
        Ok(Some(true))
    );
    assert_eq!(
        poll(PlayerState::Idle, Some(IdleReason::Cancelled)),
        Ok(None)
    );
    assert!(poll(PlayerState::Idle, Some(IdleReason::Error)).is_err());
    assert!(playback(None, Volume::from(0.5)).unwrap().unwrap().finished);
}

#[test]
fn tells_speakers_from_tvs() {
    // A BRAVIA, then a Nest Mini and a group of speakers.
    assert!(!is_speaker(Some("264197")));
    assert!(is_speaker(Some("199172")));
    assert!(is_speaker(Some("36")));
    assert!(!is_speaker(None));
    assert!(!is_speaker(Some("?")));
}
