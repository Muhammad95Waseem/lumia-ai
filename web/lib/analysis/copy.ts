import type { Dimension } from "./types";

// Static explanations for the radar tooltip (ANL-R1). The numbers themselves always come from the server.
export const DIMENSION_COPY: Record<Dimension, { explains: string; raises: string }> = {
  theory: {
    explains: "How well you answer conceptual quiz questions across different concepts.",
    raises: "Answer conceptual questions correctly in quizzes that cover several concepts.",
  },
  logic: {
    explains:
      "How completely and efficiently you solve coding tasks, including the hidden edge cases.",
    raises: "Pass all tests, including edge cases, in fewer attempts and with fewer hints.",
  },
  languages: {
    explains: "How many concepts you have practised and demonstrated in each programming language.",
    raises: "Practise and demonstrate more concepts in Python, C++ or Java.",
  },
  accuracy: {
    explains: "How often your quiz answers and code submissions are correct.",
    raises: "Score higher in quizzes and pass the tests on your first submissions.",
  },
  speed: {
    explains:
      "How quickly you finish activities that you get right, compared with the expected time.",
    raises: "Complete quizzes and coding tasks correctly in less time.",
  },
};
