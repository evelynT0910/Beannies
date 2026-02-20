export function rleEncode(values: number[]): Array<[number, number]> {
  if (values.length === 0) return [];
  const out: Array<[number, number]> = [];
  let curr = values[0];
  let count = 1;
  for (let i = 1; i < values.length; i++) {
    if (values[i] === curr) count++;
    else {
      out.push([curr, count]);
      curr = values[i];
      count = 1;
    }
  }
  out.push([curr, count]);
  return out;
}

export function rleDecode(values: Array<[number, number]>): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const [value, count] = values[i];
    for (let j = 0; j < count; j++) out.push(value);
  }
  return out;
}

