interface PsgPercussion {
  label: string;
  frequency: number;
  duty?: number;
  releaseFrames?: number;
}

export const PSG_PERCUSSION = new Map<string, PsgPercussion>([
  // The engine interprets the frequency field as the SOUND4 clock divider.
  ["H", { label: "Chimbal fechado", frequency: 64 }],
  ["OH", { label: "Chimbal aberto", frequency: 480, duty: 0, releaseFrames: 2 }],
  ["S", { label: "Caixa", frequency: 832 }],
  ["CL", { label: "Clap", frequency: 1280, duty: 0, releaseFrames: 14 }],
  // The short noise sequence gives these hits a more tonal sound.
  ["K", { label: "Bumbo", frequency: 3584, duty: 1 }],
  ["T", { label: "Tom", frequency: 896, duty: 1, releaseFrames: 9 }]
]);
