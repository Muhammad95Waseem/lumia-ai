import type { components } from "@/lib/api-types";

type Schemas = components["schemas"];

export type TaskView = Schemas["TaskView"];
export type Language = TaskView["language"];
export type VisibleTest = Schemas["VisibleTest"];
export type CaseResult = Schemas["CaseResult"];
export type Verdict = CaseResult["verdict"];
export type RunResult = Schemas["RunResult"];
export type SubmitResult = Schemas["SubmitResult"];
export type Hint = Schemas["Hint"];
export type SolutionView = Schemas["SolutionView"];
export type QuizView = Schemas["QuizView"];
export type QuizQuestionView = Schemas["QuizQuestionView"];
export type QuizResult = Schemas["QuizResult"];
export type QuizResultItem = Schemas["QuizResultItem"];
export type SubmitQuizRequest = Schemas["SubmitQuizRequest"];
export type Answers = Record<string, string | null>;
