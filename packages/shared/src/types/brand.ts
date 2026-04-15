export type BrandColor = {
  code: string;
  r: number;
  g: number;
  b: number;
};

export type BrandPalette = {
  brandId: string;
  brandName: string;
  colors: BrandColor[];
};

