export type PatternV1 = {
  width: number;
  height: number;
  palette: Array<[number, number, number]>;
  indices: number[];
  counts: Record<string, number>;
};

