/**
 * One list for Marketing tiles 6b / 6c / 6d. Add a channel here (not in each tile file).
 * Schedule / results already use their own row keys (fbig, youtube_short) and already include TikTok.
 */
(function () {
  const isEmail = (ch) => /Squarespace/i.test(ch || '') || (/email/i.test(ch || '') && !/Outlook/i.test(ch || ''));
  const TILE = [
    { key: 'email', label: 'Squarespace email', short: 'Email', cls: 'em', color: '#f0b429', go: 'email', kind: 'mix', re: { test: isEmail } },
    { key: 'facebook', label: 'Facebook', short: 'FB', cls: 'fb', color: '#6ea8fe', go: 'facebook', kind: 'place', place: 'facebook_feed', re: /Facebook/ },
    { key: 'instagram', label: 'Instagram', short: 'IG', cls: 'ig', color: '#c79bf0', go: 'instagram', kind: 'place', place: 'instagram_feed', re: /Instagram/ },
    { key: 'instagram_story', label: 'Instagram Stories', short: 'Story', cls: 'st', color: '#e58ac0', go: 'instagram', kind: 'place', place: 'instagram_story', re: null },
    { key: 'facebook_story', label: 'Facebook Stories', short: 'FB Story', cls: 'st', color: '#6ea8fe', go: 'facebook', kind: 'place', place: 'facebook_story', re: null },
    { key: 'linkedin', label: 'LinkedIn', short: 'LI', cls: 'li', color: '#4fc3c7', go: 'linkedin', kind: 'place', place: 'linkedin_feed', re: /LinkedIn/ },
    { key: 'gbp', label: 'Google Business', short: 'GBP', cls: 'gb', color: '#5fd38d', go: 'google', kind: 'gbp', re: /Google/ },
    { key: 'youtube', label: 'YouTube Shorts', short: 'YT', cls: 'yt', color: '#ff8a65', go: 'youtube', kind: 'shorts', place: 'youtube_short', re: null },
    { key: 'tiktok', label: 'TikTok', short: 'TT', cls: 'tt', color: '#38bdf8', go: 'tiktok', kind: 'place', place: 'tiktok_video', re: /TikTok/ },
    { key: 'pinterest', label: 'Pinterest', short: 'Pin', cls: 'pi', color: '#818cf8', go: 'pinterest', kind: 'place', place: 'pinterest_video_pin', re: /Pinterest/ }
  ];
  window.mkChannelDefs = {
    TILE,
    styleOf: (k) => {
      const r = TILE.find((x) => x.key === k);
      return r ? [r.short, r.cls] : [String(k), 'xx'];
    },
    barCss: () => TILE.map((r) => `.mksv .${r.cls} { background: ${r.color}; }`).join(' ') + ' .mksv .xx { background: #64748b; }'
  };
})();
