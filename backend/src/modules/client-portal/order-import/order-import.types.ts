export type ImportRowError = {
  rowNumber: number;
  orderNumber: string | null;
  error: string;
  field?: string | null;
};

export type ClientOrderImportSummary = {
  batchId: string;
  totalRows: number;
  ordersDetected: number;
  created: number;
  incomplete: number;
  invalid: number;
  duplicate: number;
  createdOrderNumbers: string[];
  incompleteOrderNumbers: string[];
  errors: ImportRowError[];
  /** M2-04 online orders: left out because a name still needs the trader's choice. */
  needsChoice?: number;
};

/** M2-04: what the trader sees before anything is created. */
export type ImportPreviewStatus = 'ready' | 'needs_choice' | 'error';

export type ImportPreviewChoice = {
  rowNumber: number;
  field: 'governorate' | 'city' | 'neighborhood';
  input: string;
  /** suggested = one close name to confirm; choose = up to 3 names to pick from. */
  kind: 'suggested' | 'choose';
  options: string[];
};

export type ImportPreviewOrder = {
  /** The order's first Excel row; picks refer to it. */
  key: number;
  rowNumbers: number[];
  orderRef: string | null;
  recipientName: string | null;
  status: ImportPreviewStatus;
  problems: Array<{ rowNumber: number; field: string | null; message: string }>;
  corrections: Array<{ rowNumber: number; field: string; from: string; to: string }>;
  choices: ImportPreviewChoice[];
  warnings: Array<{ code: 'possible_duplicate'; message: string; orderNumbers: string[] }>;
};

export type ImportPreview = {
  totalRows: number;
  ordersDetected: number;
  ready: number;
  needsChoice: number;
  withErrors: number;
  possibleDuplicates: number;
  /** Some value did not come from the template lists (corrected, guessed or chosen). */
  valuesCorrected: boolean;
  orders: ImportPreviewOrder[];
};

export type SpreadsheetRow = {
  rowNumber: number;
  values: Record<string, string>;
};

export type GroupedImportOrder = {
  orderNumber: string;
  rowNumbers: number[];
  fields: Record<string, string>;
  lines: SpreadsheetRow[];
  conflict?: { field: string; error: string };
};
