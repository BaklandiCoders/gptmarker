import { z } from 'zod';

export const MarkerSchema = z.object({
  id: z.string(),
  chatUrl: z.string().url(),
  text: z.string(),
  before: z.string(),
  after: z.string(),
  createdAt: z.number(),
  heading: z.string().optional(),
  topic: z.string().optional(),
  topicId: z.string().optional(),
  subtopic: z.string().optional(),
  subtopicId: z.string().optional(),
  note: z.string().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  topicColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  messageId: z.string().optional(),

  // V2 Extended attributes
  textNorm: z.string().optional(),
  prefixNorm: z.string().optional(),
  suffixNorm: z.string().optional(),
  turnIndex: z.number().optional(),
  blockIndex: z.number().optional(),
  charOffsetInMessage: z.number().optional(),
  scrollRatio: z.number().optional(),
  absoluteTop: z.number().optional()
});

export type Marker = z.infer<typeof MarkerSchema>;
