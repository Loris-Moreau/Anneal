import { describe, expect, it, vi } from "vitest";
import { buildPrerequisitePrompt, inferPrerequisites, MAX_CONCEPTS_FOR_GRAPH, type ChatClient, type ConceptBrief } from "../src";

const concepts: ConceptBrief[] = ["Atoms", "Molecules", "Cells", "Organs"].map((t, i) => ({ id: `c${i + 1}`, title: t, summary: `About ${t.toLowerCase()}.` }));
const clientReplying = (text: string) => {
  const complete = vi.fn(async (_i: { user: string }) => ({ text, usage: { promptTokens: 1, completionTokens: 1 }, mode: "schema" as const }));
  return { client: { model: "m", stats: {}, complete } as unknown as ChatClient, complete };
};

describe("inferPrerequisites", () => {
  it("turns the model's numbered edges into concept ids", async () => {
    const { client, complete } = clientReplying('{"concepts":[{"n":1,"requires":[]},{"n":2,"requires":[1]},{"n":3,"requires":[2]},{"n":4,"requires":[3,1]}]}');
    const { edges, dropped } = await inferPrerequisites(client, concepts);
    expect(Object.fromEntries(edges)).toEqual({ c2: ["c1"], c3: ["c2"], c4: ["c3", "c1"] });
    expect(dropped).toBe(0);
    expect(complete.mock.calls[0]![0].user).toBe(buildPrerequisitePrompt(concepts));
    expect(buildPrerequisitePrompt(concepts).split("\n")[0]).toBe("1. Atoms: About atoms.");
  });

  it("drops self-references, unknown numbers, repeated edges beyond three, and edges that would close a cycle", async () => {
    const { client } = clientReplying('{"concepts":[{"n":1,"requires":[2]},{"n":2,"requires":[1,2,9]},{"n":3,"requires":[1,1,2,4,1]},{"n":7,"requires":[1]}]}');
    const { edges, dropped } = await inferPrerequisites(client, concepts);
    expect(Object.fromEntries(edges)).toEqual({ c1: ["c2"], c3: ["c1", "c2", "c4"] });
    expect(dropped).toBe(4); // c2->c1 (cycle), c2->c2, c2->9, and the row for concept 7
  });

  it("returns nothing for an empty list or one too large to send, without calling the model", async () => {
    const { client, complete } = clientReplying("{}");
    expect((await inferPrerequisites(client, [])).edges.size).toBe(0);
    const big = Array.from({ length: MAX_CONCEPTS_FOR_GRAPH + 1 }, (_, i) => ({ id: `k${i}`, title: `T${i}`, summary: "s" }));
    expect((await inferPrerequisites(client, big)).edges.size).toBe(0);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(["not json", '{"concepts":"x"}', '{"concepts":[{"n":"a","requires":[]}]}'])("rejects an unusable reply: %s", async (text) => {
    await expect(inferPrerequisites(clientReplying(text).client, concepts)).rejects.toThrow();
  });
});
