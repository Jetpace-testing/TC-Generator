import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// TC_DATA_DIR lets tests and trial runs use a throwaway data folder.
export const DATA_DIR = process.env.TC_DATA_DIR ? path.resolve(process.env.TC_DATA_DIR) : path.join(ROOT, 'data');
export const OUTPUT_DIR = path.join(ROOT, 'output');
