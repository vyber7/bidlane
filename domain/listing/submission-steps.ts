// Indices are persisted as DraftPayload.step. Keep the order stable.
export const submissionSteps = [
  { label: "Details", title: "Vehicle Details" },
  { label: "Condition", title: "History & Condition" },
  { label: "Photos", title: "Photos" },
  { label: "Preview", title: "Preview" },
] as const;
