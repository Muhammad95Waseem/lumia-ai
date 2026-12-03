import { QuizLoader } from "@/components/quiz/QuizLoader";

// The active quiz belongs to the user's session on the API, so the Client Component below loads it with the token.
export default function QuizPage() {
  return <QuizLoader />;
}
