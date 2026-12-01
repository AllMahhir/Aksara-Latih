export type DifficultyLevel = 'dasar' | 'menengah' | 'sulit' | 'campuran';

export type LanguageMode =
  | 'otomatis'
  | 'id'
  | 'en_id'
  | 'jv_mix'
  | 'jv_latin'
  | 'jv_aksara'
  | 'ar_full'
  | 'ar_id'
  | 'ar_mix';

export type StudyMode = 'ujian' | 'belajar';

export type QuestionType = 'pg_tunggal' | 'pg_kompleks' | 'benar_salah';

export type ExamFocusMode = 'santai' | 'fokus';

export type QuizAnswerValue = number | number[] | null;

export interface FocusExitEvent {
  timestamp: string;
  reason: 'visibilitychange' | 'blur';
}

export interface QuizConfig {
  keyword: string;
  questionCount: number;
  durationMinutes: number; // 0 means unlimited time
  difficulty: DifficultyLevel;
  languageMode: LanguageMode;
  studyMode: StudyMode;
  allowComplexMcq?: boolean;
  allowTrueFalse?: boolean;
  includeDiagrams?: boolean;
  focusMode?: ExamFocusMode;
  blueprintText?: string;
  blueprintFileNames?: string[];
}

export interface QuestionItem {
  id: number;
  questionType?: QuestionType;
  passage: string;
  diagramSvg?: string;
  diagramCaption?: string;
  question: string;
  options: string[];
  correctIndex: number;
  correctIndices?: number[];
  explanation: string;
  conceptTag: string;
  chapterTag?: string;
  difficultyLabel: 'Dasar' | 'Menengah' | 'Sulit';
}

export interface StudyFormulaItem {
  label: string;
  formula: string;
  note?: string;
}

export interface StudyGuideSummary {
  overview: string;
  keyPoints: string[];
  formulas: StudyFormulaItem[];
}

export interface GeneratedQuiz {
  title: string;
  topicSummary: string;
  studyGuide?: StudyGuideSummary;
  questions: QuestionItem[];
}

export interface ConceptStat {
  concept: string;
  chapter?: string;
  total: number;
  correct: number;
  percentage: number;
}

export interface ChapterStat {
  chapter: string;
  subConcepts: ConceptStat[];
  subConceptCount: number;
  total: number;
  correct: number;
  percentage: number;
  statusLabel: 'Kuat' | 'Cukup' | 'Perlu Penguatan';
}

export interface SharedSenderMeta {
  senderLabel?: string;
  senderScore?: number;
  senderElapsedSeconds?: number;
}

export interface QuizSessionResult {
  id: string;
  createdAt: string;
  config: QuizConfig;
  quiz: GeneratedQuiz;
  answers: Record<number, QuizAnswerValue>;
  flagged: number[];
  elapsedSeconds: number;
  timedOut: boolean;
  score: number;
  correctCount: number;
  incorrectCount?: number;
  unansweredCount?: number;
  totalQuestions: number;
  conceptStats?: ConceptStat[];
  sharedFrom?: SharedSenderMeta;
  focusMode?: ExamFocusMode;
  focusExitCount?: number;
  focusExitEvents?: FocusExitEvent[];
}

export type TimeMilestone = '50' | '10';

export interface PracticeDraft {
  id: string;
  savedAt: string;
  stagedExamId?: string;
  config: QuizConfig;
  quiz: GeneratedQuiz;
  answers: Record<number, QuizAnswerValue>;
  flagged: number[];
  checkedQuestions: number[];
  currentIndex: number;
  remainingSeconds: number;
  elapsedSeconds: number;
  notifiedMilestones: TimeMilestone[];
  sharedFrom?: SharedSenderMeta;
  focusExitCount?: number;
  focusExitEvents?: FocusExitEvent[];
}

export interface StagedExamPackage {
  id: string;
  createdAt: string;
  quiz: GeneratedQuiz;
  config: QuizConfig;
  sharedFrom?: SharedSenderMeta;
  source?: 'generated' | 'shared' | 'retake';
}

export interface SharedQuizPayload {
  version: 1;
  exportedAt: string;
  config: QuizConfig;
  quiz: GeneratedQuiz;
  sender?: SharedSenderMeta;
}

export interface ReceivedSharedPackage {
  id: string;
  receivedAt: string;
  payload: SharedQuizPayload;
}

/**
 * Tracks individual AI quiz generation requests per day (max 5/day).
 * Practice sessions (retaking quizzes or resuming saved drafts) do not consume this quota.
 */
export interface AiUsageStatus {
  dateKey: string;
  used: number;
  limit: number;
  remaining: number;
  resetAt: string;
  unlimited?: boolean;
}

export type BattleStatus = 'waiting' | 'active' | 'finished';
export type BattleRole = 'host' | 'guest';
export type BattleWinReason = 'score' | 'speed' | 'draw';
export type BattleViolationType = 'screen_exit' | 'copy_attempt';

export interface BattleViolationEvent {
  type: BattleViolationType;
  timestamp: string;
  detail?: string;
}

export interface BattleParticipantSummary {
  clientId: string;
  name: string;
  role: BattleRole;
  joinedAt: string;
  connected: boolean;
  finished?: boolean;
  score?: number | null;
  correctCount?: number | null;
  incorrectCount?: number | null;
  unansweredCount?: number | null;
  elapsedSeconds?: number | null;
  answers?: Record<number, QuizAnswerValue>;
  violationCount?: number;
  screenExitCount?: number;
  copyAttemptCount?: number;
  violations?: BattleViolationEvent[];
}

export interface BattleChatMessage {
  id: string;
  senderClientId: string;
  senderName: string;
  senderRole: BattleRole;
  text: string;
  createdAt: string;
}

export interface BattleRoomClientView {
  code: string;
  status: BattleStatus;
  createdAt: string;
  expiresAt: string;
  durationMinutes: number;
  startedAtMs: number | null;
  endsAtMs: number | null;
  finishedAtMs: number | null;
  serverNowMs: number;
  title: string;
  topicSummary: string;
  questionCount: number;
  difficulty: DifficultyLevel;
  myRole: BattleRole | null;
  myFinished: boolean;
  myScore: number | null;
  myCorrectCount: number | null;
  myElapsedSeconds: number | null;
  myViolationCount?: number;
  myScreenExitCount?: number;
  myCopyAttemptCount?: number;
  myAnswers: Record<number, QuizAnswerValue>;
  participants: BattleParticipantSummary[];
  chatMessages?: BattleChatMessage[];
  quiz?: GeneratedQuiz;
  config?: QuizConfig;
  winnerClientId: string | null;
  winReason: BattleWinReason | null;
}

export interface BattleHistoryEntry {
  id: string;
  code: string;
  finishedAt: string;
  durationMinutes: number;
  title: string;
  topicSummary: string;
  questionCount: number;
  difficulty: DifficultyLevel;
  myClientId: string;
  myRole: BattleRole;
  winnerClientId: string | null;
  winReason: BattleWinReason | null;
  participants: BattleParticipantSummary[];
  quiz: GeneratedQuiz;
  config?: QuizConfig;
}

export type AiAccessStatusState =
  | 'none'
  | 'pending'
  | 'active'
  | 'rejected'
  | 'revoked'
  | 'expired'
  | 'exhausted';

export type AiAccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AiAccessRequestView {
  id: string;
  alias: string;
  reason?: string;
  status: AiAccessRequestStatus;
  createdAt: string;
  reviewedAt?: string;
  rejectionReason?: string;
}

export interface AiAccessGrantView {
  sessionId: string;
  requestId: string;
  alias: string;
  initialQuota: number;
  remainingQuota: number;
  generatedCount: number;
  approvedAt: string;
  expiresAt: string;
  revokedAt?: string;
  status: 'active' | 'revoked' | 'expired' | 'exhausted';
}

export interface AiAccessStatusResponse {
  status: AiAccessStatusState;
  hasSession: boolean;
  activeGrant: AiAccessGrantView | null;
  latestRequest: AiAccessRequestView | null;
}

export type AccessAuditEventType =
  | 'request_created'
  | 'request_approved'
  | 'request_rejected'
  | 'package_generated'
  | 'quota_exhausted'
  | 'access_expired'
  | 'access_revoked'
  | 'admin_code_changed';

export interface AccessAuditLogItem {
  id: string;
  type: AccessAuditEventType;
  timestamp: string;
  alias?: string;
  requestId?: string;
  message: string;
  meta?: Record<string, string | number>;
}

export interface AdminDashboardSummary {
  pendingCount: number;
  activeCount: number;
  totalPackagesGenerated: number;
}

export interface AdminDashboardData {
  summary: AdminDashboardSummary;
  requests: AiAccessRequestView[];
  grants: AiAccessGrantView[];
  auditLogs: AccessAuditLogItem[];
}

export type GenerationProgressStep =
  | 'queued'
  | 'reading_docs'
  | 'indexing_rag'
  | 'mapping_indicators'
  | 'generating_batch'
  | 'verifying_dedup'
  | 'completed'
  | 'error';

export interface GenerationProgressState {
  jobId: string;
  step: GenerationProgressStep;
  percent: number;
  label: string;
  detail?: string;
  completedBatches?: number;
  totalBatches?: number;
  updatedAt: number;
}


