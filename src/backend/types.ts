export interface QueryHistoryItem {
  q: string;
  a: string;
}

export interface QueryRequest {
  question: string;
  user_id: string;
  thread_id: string;
  history: QueryHistoryItem[];
}
