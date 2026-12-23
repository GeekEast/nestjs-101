const paths = {
  check: 'M5 12l4 4 10-10',
  left: 'm14 6-6 6 6 6',
  right: 'm10 6 6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  video: 'M4 6h10q2 0 2 2v8q0 2-2 2H4q-2 0-2-2V8q0-2 2-2ZM16 10l6-3v10l-6-3',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18m-14 5h3',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18',
  layers: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  sunset: 'M2 18h20M5 21h14M6 15a6 6 0 0 1 12 0M2 14h1m18 0h1M12 4v2M4 7l2 2m12 0 2-2',
  close: 'm6 6 12 12M6 18 18 6',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Brand() {
  return (
    <span className="brand">
      <svg aria-hidden="true" viewBox="0 0 40 40" width="35" height="35" fill="currentColor">
        {[0, 90, 180, 270].map((turn) => (
          <path
            key={turn}
            transform={`rotate(${turn} 20 20)`}
            d="M19 19C11 18 7 14 7 8a6 6 0 0 1 12 0Z"
          />
        ))}
      </svg>
      CareFlow
    </span>
  );
}

export function Hills() {
  return (
    <svg aria-hidden="true" className="landscape" viewBox="0 0 440 144" fill="none">
      <circle cx="256" cy="76" r="55" fill="#ffb36c" />
      <path fill="#fdd3b5" d="M23 144Q92 63 184 91T323 101L394 144Z" />
      <path fill="#f69178" d="M146 144Q262 54 364 81Q404 93 437 144Z" />
      <path fill="#c85e53" d="M1 144Q46 93 127 108T301 144Z" />
      <path fill="#77384a" d="M188 144Q340 65 440 144Z" />
      <g stroke="#532439" strokeLinecap="round" strokeWidth="2.2">
        <path d="M60 144Q64 106 49 74M60 127Q50 104 29 103M60 136Q66 114 83 108M361 144Q345 98 374 38M355 120Q357 83 330 72M356 129Q369 93 398 88" />
        <path d="M128 52q10-1 15 7 1-9 12-13M161 32q9 0 12 5 3-8 10-9" />
      </g>
      <g fill="#532439">
        <path d="M56 94Q31 82 42 58Q59 65 56 94M60 116Q55 92 79 83Q79 103 60 116M55 117Q22 117 18 96Q48 94 55 117M68 123Q75 97 101 104Q89 123 68 123" />
        <path d="M364 66Q360 31 392 13Q392 46 364 66M360 78Q338 62 344 37Q363 44 360 78M358 91Q377 48 402 55Q389 82 358 91M350 97Q324 95 313 66Q343 64 350 97M366 111Q392 75 422 85Q400 108 366 111M354 124Q331 123 316 100Q342 96 354 124" />
      </g>
    </svg>
  );
}
