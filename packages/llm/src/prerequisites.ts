/**
 * prerequisites.ts: asking the model which concepts of a deck depend on which, to build the concept graph.
 *
 * Documents have no links to follow, so their prerequisite edges come from the model: one call that sees the list of
 * concept titles with a short summary of each. The reply is checked before use: unknown numbers, self-references
 * and anything that would create a cycle are dropped, so a confused model can never produce a graph the study queue
 * cannot use.
 */
import { z } from "zod";
import type { ChatClient } from "./client";
import { extractJson } from "./json";

/** A concept as the model sees it. */
export interface ConceptBrief {
  id: string;
  title: string;
  /** The first words of the concept's text. */
  summary: string;
}

/** Most concepts sent in one call. Larger decks keep their other edges and get a warning. */
export const MAX_CONCEPTS_FOR_GRAPH = 80;

/** The model's reply as validated: for each concept number, the numbers it requires. */
const Reply = z.object({ concepts: z.array(z.object({ n: z.number().int(), requires: z.array(z.number().int()).default([]) })) });

/** JSON schema sent to providers that support structured output. */
const JSON_SCHEMA = {
  type: "object",
  properties: { concepts: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, requires: { type: "array", items: { type: "integer" } } }, required: ["n", "requires"], additionalProperties: false } } },
  required: ["concepts"],
  additionalProperties: false,
};

/** The fixed instructions for the prerequisite map. */
const SYSTEM = `You build a prerequisite map for a study deck.
You get numbered concepts with a short summary each. For every concept, list the numbers of the other concepts a learner must understand BEFORE this one can make sense.
Rules: only direct, necessary prerequisites; at most 3 per concept; never the concept itself; do not link concepts just because one comes after the other in the text; a concept with no prerequisites gets an empty list. Introductory concepts usually have none.
Reply with JSON only.`;

/** The request: the numbered concepts. */
export function buildPrerequisitePrompt(concepts: readonly ConceptBrief[]): string {
  return concepts.map((c, i) => `${i + 1}. ${c.title}: ${c.summary}`).join("\n");
}

/**
 * Asks the model for prerequisite edges.
 * @returns for each concept id with prerequisites, the ids it requires; edges are acyclic and refer to known concepts
 * @throws if the model call fails or the reply is not the expected JSON; callers treat that as "no edges"
 */
export async function inferPrerequisites(client: ChatClient, concepts: readonly ConceptBrief[], signal?: AbortSignal): Promise<{ edges: Map<string, string[]>; dropped: number }> {
  if (concepts.length === 0 || concepts.length > MAX_CONCEPTS_FOR_GRAPH) return { edges: new Map(), dropped: 0 };
  const r = await client.complete({ system: SYSTEM, user: buildPrerequisitePrompt(concepts), schemaName: "prerequisites", schema: JSON_SCHEMA, ...(signal ? { signal } : {}) });
  const parsed = Reply.safeParse(extractJson(r.text));
  if (!parsed.success) throw new Error(`the model returned an unusable prerequisite map: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const edges = new Map<string, string[]>();
  let dropped = 0;
  /** True if `to` can already reach `from` through accepted edges, so adding from -> to would close a cycle. */
  const reaches = (start: string, target: string, seen = new Set<string>()): boolean => {
    if (start === target) return true;
    if (seen.has(start)) return false;
    seen.add(start);
    return (edges.get(start) ?? []).some((n) => reaches(n, target, seen));
  };
  for (const row of parsed.data.concepts) {
    const concept = concepts[row.n - 1];
    if (!concept) {
      dropped += row.requires.length;
      continue;
    }
    for (const k of [...new Set(row.requires)].slice(0, 3)) {
      const dep = concepts[k - 1];
      // concept requires dep: edge concept -> dep. A cycle appears if dep already (transitively) requires concept.
      if (!dep || dep.id === concept.id || reaches(dep.id, concept.id)) {
        dropped++;
        continue;
      }
      edges.set(concept.id, [...(edges.get(concept.id) ?? []), dep.id]);
    }
  }
  return { edges, dropped };
}
