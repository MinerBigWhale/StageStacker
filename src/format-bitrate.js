function formatBitrate(bitsPerSecond) {
  const bitrate = typeof bitsPerSecond === 'number'
    ? bitsPerSecond
    : typeof bitsPerSecond === 'string' && bitsPerSecond.trim()
      ? Number(bitsPerSecond)
      : Number.NaN;

  if (!Number.isFinite(bitrate) || bitrate < 0) return 'unknown';
  return `${Math.round(bitrate / 1000)} kbps`;
}

module.exports = formatBitrate;
