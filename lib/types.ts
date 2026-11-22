export type MaterialKind = 'transcript' | 'handout' | 'notes' | 'past_paper';

export const MATERIAL_KINDS: { value: MaterialKind; label: string }[] = [
  { value: 'transcript', label: 'Transcript' },
  { value: 'handout', label: 'Handout' },
  { value: 'notes', label: 'My notes' },
  { value: 'past_paper', label: 'Past paper' },
];

export interface Course {
  id: string;
  user_id: string;
  code: string;
  name: string;
  instructor: string | null;
  created_at: string;
}

export interface Lecture {
  id: string;
  course_id: string;
  number: number;
  title: string | null;
}

export interface Material {
  id: string;
  lecture_id: string | null;
  course_id: string;
  kind: MaterialKind;
  title: string | null;
  content: string;
  token_count: number | null;
  created_at: string;
}

export interface ExamAlert {
  point: string;
  quote: string;
  handout_ref: string | null;
}

export interface Note {
  id: string;
  lecture_id: string;
  markdown: string;
  exam_alerts: ExamAlert[];
  model: string;
  created_at: string;
}

export interface QuizQuestion {
  lecture: number;
  type: 'mcq' | 'short';
  prompt: string;
  options?: string[];
  answer: string;
  explanation: string;
  fromExamAlert: boolean;
}

export type LectureStatus = 'empty' | 'material' | 'transcript' | 'notes';

export type ExamKind = 'midterm' | 'final' | 'custom';

export interface Exam {
  id: string;
  course_id: string;
  kind: ExamKind;
  title: string;
  lecture_from: number;
  lecture_to: number;
  exam_date: string | null;
  created_at: string;
}

export interface Topic {
  id: string;
  lecture_id: string;
  lecture: number;
  position: number;
  title: string;
  importance: 1 | 2 | 3;
  reason: string | null;
  markdown: string;
}

export interface BankQuestion {
  id: string;
  topic_id: string;
  lecture: number;
  type: 'mcq' | 'short' | 'long';
  marks: number;
  prompt: string;
  options: string[] | null;
  answer: string;
  explanation: string;
}

// One row per lecture in an exam's range: what material it has and how far exam prep has got.
export interface CoverageRow {
  lecture: number;
  lectureId: string | null;
  title: string | null;
  transcript: boolean;
  handout: boolean;
  notesId: string | null;      // latest notes version
  topicsReady: boolean;        // topics built from that version
  questions: number;
}

export type RequirementKind = 'content' | 'format' | 'submission';

export interface Requirement {
  text: string;
  kind: RequirementKind;
}

export interface AssignmentFile {
  media_type: string;   // application/pdf or image/*
  data: string;         // base64
}

export interface CopiedPassage {
  text: string;         // the solution's words
  source: string;       // which course material they match
}

export interface AssignmentCheck {
  unmet: { requirement: number; problem: string }[];   // 1-based requirement numbers
  mistakes: string[];
  copied: CopiedPassage[];
  placeholders: string[];
  checkedAt: string;
}

export interface Assignment {
  id: string;
  course_id: string;
  title: string;
  file_name: string | null;
  instructions: string;
  lecture_from: number | null;
  lecture_to: number | null;
  student_name: string | null;
  student_id: string | null;
  requirements: Requirement[];
  notes: string | null;
  markdown: string | null;
  check_result: AssignmentCheck | null;
  model: string | null;
  created_at: string;
  updated_at: string;
}
