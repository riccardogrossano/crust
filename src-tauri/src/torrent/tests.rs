use super::*;

#[test]
fn tells_torrents_from_files() {
    let path = Path::new("torrent:08ada5/3/A film.mkv");
    assert!(is_torrent(path));
    assert_eq!(parse(path), Some(("08ada5", 3)));
    assert!(!is_torrent(Path::new("/films/torrent:1/2/a.mkv")));
    assert_eq!(parse(Path::new("torrent:08ada5/x/a.mkv")), None);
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
        assert!(torrents.list("magnet:?nothing").await.is_err());
        assert!(torrents.list("/missing.torrent").await.is_err());

        let (hash, _) = parse(Path::new(&video.path)).unwrap();
        let dir = ffmpeg::base_dir().join(format!("torrent-{hash}"));
        std::fs::create_dir_all(&dir).unwrap();
        // Both, since a piece can cross two files.
        for name in ["a.mp4", "b.txt"] {
            std::fs::copy(source.join(name), dir.join(name)).unwrap();
        }
        let download = torrents.download(Path::new(&video.path)).await.unwrap();
        assert!(download.is_complete());
        let mut end = Vec::new();
        let mut stream = download.read_from(299_990).await.unwrap();
        stream.read_to_end(&mut end).await.unwrap();
        assert_eq!(end, content[299_990..]);
        drop((stream, download));

        torrents.close().await;
        assert!(!dir.exists());
        assert!(torrents.download(Path::new(&video.path)).await.is_err());
        std::fs::remove_dir_all(source).unwrap();
    });
}
