import { z } from 'zod';

export const SubtopicSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
});

export const MarkerTopicSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  chatUrl: z.string().url().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  subtopics: z.array(SubtopicSchema).default([]),
  createdAt: z.number()
});

export type Subtopic = z.infer<typeof SubtopicSchema>;
export type MarkerTopic = z.infer<typeof MarkerTopicSchema>;
