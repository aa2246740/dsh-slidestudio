import type { RenderElement } from "@open-slidestudio/canvas-session";

export type TableRows = NonNullable<RenderElement["tableRows"]>;
export type TableCell = TableRows[number][number];
export type CellCoord = { row: number; col: number };
export type CellRange = { r1: number; r2: number; c1: number; c2: number };
export type TableDensity = {
  dense: boolean;
  border: number;
  rowCount: number;
  tableFontPx: number;
  style: RenderElement["templateTableStyle"];
  unit: number;
};
export type TableBuildOpts = {
  interactive: boolean;
  selected: boolean;
  anchor: CellCoord;
  active: CellCoord;
  onSelectCell: (ev: MouseEvent, row: number, col: number) => void;
  onEditCell: (ev: MouseEvent, row: number, col: number) => void;
};
