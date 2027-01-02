use super::*;

#[test]
fn tells_torrents_from_files() {
    let path = Path::new("torrent:08ada5/3/A film.mkv");
    assert!(is_torrent(path));
    assert_eq!(parse(path), Some(("08ada5", 3)));
    assert!(!is_torrent(Path::new("/films/torrent:1/2/a.mkv")));
    assert_eq!(parse(Path::new("torrent:08ada5/x/a.mkv")), None);
}

#[test]
fn counts_only_who_is_sending() {
    let senders = Senders::default();
    let start = Instant::now();
    let count = |a, b, seconds| {
        let received = [("a".to_string(), a), ("b".to_string(), b)];
        senders.count(received.into_iter(), start + Duration::from_secs(seconds))
    };
    assert_eq!(count(0, 0, 0), 0);
    assert_eq!(count(10, 0, 1), 1);
    assert_eq!(count(10, 5, 2), 2);
    // The first one stopped.
    assert_eq!(count(10, 9, 6), 1);
    assert_eq!(count(10, 9, 20), 0);
}

#[test]
fn joins_the_pieces_of_a_file() {
    // Pieces of 10 bytes; the file has 40, from the fifth byte of the first piece.
    let parts = |pieces: &[usize]| join(pieces.iter().copied(), 10, 5, 40);
    assert_eq!(parts(&[]), []);
    assert_eq!(parts(&[0, 1, 3]), [(0, 15), (25, 35)]);
    assert_eq!(parts(&[0, 1, 2, 3, 4]), [(0, 40)]);
}

#[test]
fn stays_only_a_little_ahead() {
    let size = 10 * AHEAD;
    assert_eq!(next_missing(&[], 0, size), Some(0));
    assert_eq!(next_missing(&[(0, 50)], 10, size), Some(50));
    // Enough, then not any more, then after a jump.
    let parts = [(0, AHEAD + 5)];
    assert_eq!(next_missing(&parts, 5, size), None);
    assert_eq!(next_missing(&parts, 6, size), Some(AHEAD + 5));
    assert_eq!(next_missing(&parts, 2 * AHEAD, size), Some(2 * AHEAD));
    assert_eq!(next_missing(&[(size - 50, size)], size - 20, size), None);
}

/// Serves a torrent from files that are already on the disk, without any other computer.
#[test]
fn reads_a_torrent_and_deletes_it() {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let source = std::env::temp_dir().join(format!("crust-torrent-{}", std::process::id()));
        std::fs::create_dir_all(&source).unwrap();
        let content: Vec<u8> = (0..300_000).map(|i| (i % 251) as u8).collect();
        std::fs::write(source.join("a.mp4"), &content).unwrap();
        std::fs::write(source.join("b.txt"), "no").unwrap();
        let created = librqbit::create_torrent(
            &source,
            Default::default(),
            &librqbit::spawn_utils::BlockingSpawner::new(1),
        )
        .await
        .unwrap();
        let file = source.join("x.torrent");
        std::fs::write(&file, created.as_bytes().unwrap()).unwrap();

        let torrents = Torrents::default();
        let files = torrents.list(file.to_str().unwrap()).await.unwrap();
        let video = files.iter().find(|f| f.path.ends_with("/a.mp4")).unwrap();
        assert_eq!(video.size, content.len() as u64);
        // A link already opened needs no search.
        let (hash, _) = parse(Path::new(&video.path)).unwrap();
        let magnet = format!("magnet:?xt=urn:btih:{hash}");
        let again = torrents.list(&magnet).await.unwrap();
        assert_eq!(again.len(), files.len());
        assert!(torrents.list("magnet:?nothing").await.is_err());
        assert!(torrents.list("/missing.torrent").await.is_err());

        let dir = ffmpeg::base_dir().join(format!("torrent-{hash}"));
        std::fs::create_dir_all(&dir).unwrap();
        // Both, since a piece can cross two files.
        for name in ["a.mp4", "b.txt"] {
            std::fs::copy(source.join(name), dir.join(name)).unwrap();
        }
        let download = torrents.download(Path::new(&video.path)).await.unwrap();
        assert!(download.is_complete());
        assert_eq!(download.parts(), [(0, 300_000)]);
        let mut end = Vec::new();
        let mut stream = download.read_from(299_990).await.unwrap();
        stream.read_to_end(&mut end).await.unwrap();
        assert_eq!(end, content[299_990..]);
        assert!(!download.progress().whole);
        torrents
            .set_whole(Path::new(&video.path), true)
            .await
            .unwrap();
        assert!(download.progress().whole);
        let follower = tokio::spawn(download.follow());
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!follower.is_finished());
        drop((stream, download));
        // It must not go on downloading a file nobody uses.
        timeout(Duration::from_secs(5), follower)
            .await
            .unwrap()
            .unwrap();

        torrents.close().await;
        assert!(!dir.exists());
        assert!(torrents.download(Path::new(&video.path)).await.is_err());
        std::fs::remove_dir_all(source).unwrap();
    });
}
