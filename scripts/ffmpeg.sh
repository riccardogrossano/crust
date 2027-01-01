#!/usr/bin/env bash
# Builds the reduced FFmpeg that goes inside the app, with only what src-tauri/src/ffmpeg.rs uses,
# into src-tauri/binaries. Usage: scripts/ffmpeg.sh [target], by default the one of this computer.
# Needs a C compiler, make, meson, ninja and pkg-config; on Intel also nasm. Windows is built on
# Linux, with mingw-w64 and its zlib.
set -euo pipefail

FFMPEG=9.1
FFMPEG_SHA=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
DAV1D=1.6.0
DAV1D_SHA=bf6e056c1260cd0de03bacc41a49c738809750c7c3544ec2629070dc512562b7

target=${1:-$(rustc -vV | sed -n 's/^host: //p')}
root=$(cd "$(dirname "$0")/.." && pwd)
out=$root/src-tauri/binaries
work=$root/src-tauri/target/ffmpeg/$target
prefix=$work/prefix
jobs=$(getconf _NPROCESSORS_ONLN)

fetch() { # url, checksum, folder
  local file=$work/${1##*/}
  [ -f "$file" ] || curl -fsSL --retry 3 -o "$file" "$1"
  echo "$2  $file" | { sha256sum -c - 2>/dev/null || shasum -a 256 -c -; } >/dev/null ||
    { echo "Wrong checksum: $file" >&2; exit 1; }
  rm -rf "$work/$3" && mkdir -p "$work/$3"
  tar -xf "$file" -C "$work/$3" --strip-components 1
}

mkdir -p "$work" "$out"
fetch "https://downloads.videolan.org/pub/videolan/dav1d/$DAV1D/dav1d-$DAV1D.tar.xz" $DAV1D_SHA dav1d
fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz" $FFMPEG_SHA ffmpeg

arch=${target%%-*}
exe=
cflags=
ldflags=
platform=()
cross=()
case $target in
*-apple-darwin)
  # Apple has its own name for it.
  clang=${arch/aarch64/arm64}
  cflags="-arch $clang -mmacosx-version-min=11.0"
  ldflags=$cflags
  platform=(--enable-cross-compile --target-os=darwin --arch="$arch" --cc=clang)
  cat >"$work/cross.ini" <<EOF
[binaries]
c = ['clang', '-arch', '$clang', '-mmacosx-version-min=11.0']
ar = 'ar'
strip = 'strip'
[host_machine]
system = 'darwin'
cpu_family = '$arch'
cpu = '$arch'
endian = 'little'
EOF
  cross=(--cross-file "$work/cross.ini")
  ;;
x86_64-pc-windows-msvc)
  exe=.exe
  ldflags=-static
  platform=(--enable-cross-compile --target-os=mingw32 --arch=x86_64 --cross-prefix=x86_64-w64-mingw32-)
  cross=(--cross-file "$work/dav1d/package/crossfiles/x86_64-w64-mingw32.meson")
  ;;
*-linux-gnu) ;;
*)
  echo "Unknown target: $target" >&2
  exit 1
  ;;
esac

# dav1d decodes AV1, which FFmpeg alone cannot.
rm -rf "$prefix" "$work/build-dav1d"
meson setup "$work/build-dav1d" "$work/dav1d" ${cross[@]+"${cross[@]}"} \
  --prefix="$prefix" --libdir=lib --buildtype=release --default-library=static \
  -Denable_tools=false -Denable_tests=false
ninja -C "$work/build-dav1d" install

mkdir -p "$work/build" && cd "$work/build"
# Only our dav1d, never the libraries of this computer.
export PKG_CONFIG_LIBDIR=$prefix/lib/pkgconfig PKG_CONFIG_PATH=
"$work/ffmpeg/configure" ${platform[@]+"${platform[@]}"} \
  --extra-cflags="$cflags" --extra-ldflags="$ldflags" \
  --pkg-config=pkg-config --pkg-config-flags=--static \
  --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-network \
  --disable-ffplay --enable-zlib --enable-libdav1d \
  --enable-protocol=file,pipe \
  --enable-demuxer=matroska,mov,mp3,aac,flac,wav,ogg \
  --enable-decoder=h264,hevc,vp8,vp9,libdav1d,mpeg1video,mpeg2video,mpeg4,msmpeg4v3,vc1,mjpeg,prores \
  --enable-decoder=aac,aac_latm,ac3,eac3,dca,truehd,mlp,mp3,mp2,flac,opus,vorbis,alac \
  --enable-decoder=pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,pcm_bluray,pcm_dvd \
  --enable-decoder=subrip,srt,ass,ssa,movtext,webvtt,text \
  --enable-encoder=mjpeg,aac,webvtt \
  --enable-muxer=matroska,mjpeg,webvtt \
  --enable-parser=h264,hevc,vp8,vp9,av1,mpegvideo,mpeg4video,vc1,mjpeg \
  --enable-parser=aac,aac_latm,ac3,dca,mlp,mpegaudio,flac,opus,vorbis \
  --enable-bsf=extract_extradata,aac_adtstoasc,vp9_superframe,vp9_superframe_split \
  --enable-bsf=h264_mp4toannexb,hevc_mp4toannexb,av1_frame_merge,av1_frame_split \
  --enable-filter=scale,format,aresample,aformat,null,anull,trim,atrim,transpose,hflip,vflip,rotate
make -j"$jobs" ffmpeg$exe ffprobe$exe

# Not just `ffmpeg`: the Linux packages would replace the one of the system.
for name in ffmpeg ffprobe; do
  cp "$name$exe" "$out/crust-$name-$target$exe"
done
{
  echo "Crust includes parts of FFmpeg $FFMPEG (https://ffmpeg.org) and dav1d $DAV1D (https://code.videolan.org/videolan/dav1d)."
  echo "Their code is at https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz and https://downloads.videolan.org/pub/videolan/dav1d/$DAV1D/dav1d-$DAV1D.tar.xz,"
  echo "and scripts/ffmpeg.sh in the code of Crust builds them."
  printf '\n\n== FFmpeg, LGPL 2.1 or later ==\n\n'
  cat "$work/ffmpeg/COPYING.LGPLv2.1"
  printf '\n\n== dav1d, BSD 2-Clause ==\n\n'
  cat "$work/dav1d/COPYING"
} >"$out/licenses.txt"
ls -l "$out"
