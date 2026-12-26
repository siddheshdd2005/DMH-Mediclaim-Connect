import React, { useRef, useState } from 'react';

function formatTime(value) {
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = String(seconds % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + remainder : minutes + ':' + remainder;
}

export function SeekableAudio({ src, chat = false }) {
  const player = useRef(null);
  const [{ current, duration }, setTimeline] = useState({ current: 0, duration: 0 });

  function syncTimeline() {
    const audio = player.current;
    if (!audio) return;
    const length = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0;
    setTimeline({
      current: Number.isFinite(audio.currentTime) ? Math.min(audio.currentTime, length) : 0,
      duration: length
    });
  }

  function seek(event) {
    if (!player.current || !duration) return;
    player.current.currentTime = Number(event.currentTarget.value);
    syncTimeline();
  }

  const ready = duration > 0;
  const elapsedText = formatTime(current);
  const durationText = formatTime(duration);
  const className = chat ? 'dmh-audio-player dmh-audio-player--chat' : 'dmh-audio-player';

  return (
    <div className={className} data-seek-ready={ready ? '' : undefined}>
      <audio ref={player} src={src} controls preload="metadata"
        onLoadedMetadata={syncTimeline} onDurationChange={syncTimeline} onProgress={syncTimeline}
        onTimeUpdate={syncTimeline} onSeeked={syncTimeline} onEmptied={syncTimeline} />
      {ready && (
        <>
          <input className="dmh-audio-seek" type="range" min={0} max={duration} step="any"
            value={current} onChange={seek} aria-label="Seek audio" aria-valuetext={elapsedText + ' of ' + durationText} />
          <div className="dmh-audio-times" aria-hidden="true">
            <span>{elapsedText}</span>
            <span>{durationText}</span>
          </div>
        </>
      )}
    </div>
  );
}
