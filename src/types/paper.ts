export interface PaperMetadata {
  title: string;
  subtitle: string;
  courseCode: string;
  courseTitle: string;
  studentName: string;
  studentId: string;
  classRoll: string;
  department: string;
  university: string;
  collegeFull: string;
  instructorName: string;
  instructorTitle: string;
  submissionDate: string;
  citationStyle: string;
}

export interface DataTable {
  id: string;
  number: string;
  title: string;
  headers: string[];
  rows: (string | number)[][];
  sourceNote: string;
}

export interface ChartSeriesPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

export interface ChartSpec {
  id: string;
  number: string;
  title: string;
  yAxisLabel: string;
  primaryLabel: string;
  secondaryLabel?: string;
  unit: string;
  points: ChartSeriesPoint[];
  sourceNote: string;
}

export type DiagramKind =
  | 'exclusion-gap'
  | 'theoretical-model'
  | 'mfs-ecosystem'
  | 'marginalized-pathways'
  | 'fraud-lifecycle'
  | 'barriers-to-policy';

export interface DiagramSpec {
  id: string;
  number: string;
  title: string;
  kind: DiagramKind;
  caption: string;
  sourceNote?: string;
}

export interface PaperSection {
  id: string;
  number: string;
  title: string;
  paragraphs: string[];
  table?: DataTable;
  chart?: ChartSpec;
  diagram?: DiagramSpec;
  footnote?: string;
}

export interface PaperChapter {
  id: string;
  number: number;
  title: string;
  sections: PaperSection[];
}

export interface ReferenceItem {
  id: string;
  citation: string;
}

export interface AppendixItem {
  id: string;
  label: string;
  title: string;
  intro: string;
  items: { heading: string; detail: string }[];
}
