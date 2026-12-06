// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Study } from "../src/components/Study";
import { setKey } from "../src/lib/settings";
import { NOW, record, renderWith, services } from "./helpers";

const prompt = (text: RegExp) => screen.findByText(text);
async function start(opts: { store?: ReturnType<typeof services>; deckId?: string } = {}) {
  const s = opts.store ?? services();
  if (!(await s.store.getDeck("bio"))) await s.store.putDeck(record());
  const onDone = vi.fn();
  const view = renderWith(<Study id={opts.deckId ?? "bio"} onDone={onDone} />, s);
  return { ...view, s, onDone, user: userEvent.setup() };
}

describe("Study", () => {
  it("shows the prompt only, reveals the answer on request, and records a review with its schedule", async () => {
    const { s, user } = await start();
    await prompt(/The powerhouse of the cell/);
    expect(screen.queryByText("mitochondria")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show the answer" }));
    expect(screen.getByText("mitochondria")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Good" }));
    const state = (await s.store.getStates("bio")).get("a1")!;
    expect(state.reps).toBe(1);
    expect(state.due > NOW.toISOString()).toBe(true);
    expect(await s.store.listReviews("bio")).toMatchObject([{ cardId: "a1", rating: 3, gradedBy: "self" }]);
    expect(await screen.findByText(/The cell's control centre|Why does folding/)).toBeTruthy(); // the next card
  });

  it("only offers cards of unlocked concepts: organs wait until cells are learned", async () => {
    const { user } = await start();
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      seen.push((await screen.findByText(/The powerhouse|control centre|Why does folding/)).textContent!);
      await user.click(screen.getByRole("button", { name: "Show the answer" }));
      await user.click(screen.getByRole("button", { name: "Good" }));
    }
    expect(seen.join()).not.toContain("pumps blood");
    expect(await screen.findByText("Session complete: 3 reviews.")).toBeTruthy();
  });

  it("checks a typed answer by string match, suggests a rating, and credits the grader when you accept it", async () => {
    const { s, user } = await start();
    await prompt(/The powerhouse/);
    await user.type(screen.getByLabelText("Your answer"), "Mitochondrion");
    await user.click(screen.getByRole("button", { name: "Check my answer" }));
    expect(await screen.findByText("Correct")).toBeTruthy();
    expect(screen.getByText(/decided by string match/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Good (suggested)" }));
    expect((await s.store.listReviews("bio"))[0]).toMatchObject({ rating: 3, gradedBy: "tier1" });
  });

  it("marks the review as an override when you rate differently from the suggestion", async () => {
    const { s, user } = await start();
    await prompt(/The powerhouse/);
    await user.type(screen.getByLabelText("Your answer"), "mitochondria");
    await user.click(screen.getByRole("button", { name: "Check my answer" }));
    await user.click(await screen.findByRole("button", { name: "Easy" }));
    expect((await s.store.listReviews("bio"))[0]).toMatchObject({ rating: 4, gradedBy: "override" });
  });

  it("brings a card rated Again back once at the end of the session", async () => {
    const { user } = await start();
    await prompt(/The powerhouse/);
    await user.type(screen.getByLabelText("Your answer"), "ribosome");
    await user.click(screen.getByRole("button", { name: "Check my answer" }));
    expect(await screen.findByText("Incorrect")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Again (suggested)" }));
    for (let i = 0; i < 2; i++) { await user.click(screen.getByRole("button", { name: "Show the answer" })); await user.click(screen.getByRole("button", { name: "Good" })); }
    expect(screen.getByText(/The powerhouse of the cell/)).toBeTruthy(); // back again
    expect(screen.getByText(/card 4 of 4/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show the answer" }));
    await user.click(screen.getByRole("button", { name: "Again" })); // Again twice does not loop forever
    expect(await screen.findByText(/Session complete: 4 reviews/)).toBeTruthy();
  });

  it("finishes with a summary and goes back", async () => {
    const s = services();
    await s.store.putDeck(record());
    const { user, onDone } = await start({ store: s });
    for (let i = 0; i < 3; i++) { await user.click(await screen.findByRole("button", { name: "Show the answer" })); await user.click(screen.getByRole("button", { name: "Good" })); }
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(onDone).toHaveBeenCalled();
  });

  it("says when there is nothing to study, and when the deck is gone", async () => {
    const s = services();
    await s.store.setSetting("study", { newPerDay: 0, retention: 0.9 });
    await start({ store: s });
    expect(await screen.findByText("Nothing to study right now.")).toBeTruthy();
    renderWith(<Study id="missing" onDone={() => {}} />, services());
    expect((await screen.findByRole("alert")).textContent).toContain("no longer on this device");
  });

  describe("with an LLM judge", () => {
    const completion = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 3 } }), text: async () => "", headers: { get: () => null } }) as unknown as Response;
    const withJudge = async (fetchImpl: typeof fetch) => {
      const s = services({ fetch: fetchImpl });
      await s.store.setSetting("llm", { provider: "openai", baseUrl: "", model: "gpt-x", useJudge: true });
      await setKey(s.store, "sk-test");
      await s.store.setSetting("study", { newPerDay: 20, retention: 0.9 });
      await s.store.putDeck(record());
      return s;
    };
    const toExplanationCard = async (user: ReturnType<typeof userEvent.setup>) => {
      for (let i = 0; i < 2; i++) { await user.click(await screen.findByRole("button", { name: "Show the answer" })); await user.click(screen.getByRole("button", { name: "Good" })); }
      await screen.findByText(/Why does folding/);
    };

    it("asks the model about an explanation, shows what it missed, and calls it tier 3", async () => {
      const f = vi.fn(async () => completion('{"verdict":"partial","missing":["Folding raises the surface area."],"explanation":"Half there."}')) as unknown as typeof fetch;
      const { user } = await start({ store: await withJudge(f) });
      await toExplanationCard(user);
      await user.type(screen.getByLabelText("Your answer"), "The membrane is folded.");
      await user.click(screen.getByRole("button", { name: "Check my answer" }));
      expect(await screen.findByText("Partly correct")).toBeTruthy();
      expect(screen.getByText(/decided by LLM judge/)).toBeTruthy();
      expect(screen.getByText("Missing: Folding raises the surface area.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Hard (suggested)" })).toBeTruthy();
      const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { headers: Record<string, string> }];
      expect(url).toBe("https://api.openai.com/v1/chat/completions");
      expect(init.headers.Authorization).toBe("Bearer sk-test");
    });

    it("falls back to self-rating when the model fails", async () => {
      const f = vi.fn(async () => ({ ok: false, status: 401, text: async () => "bad key", json: async () => ({}), headers: { get: () => null } }) as unknown as Response) as unknown as typeof fetch;
      const { user } = await start({ store: await withJudge(f) });
      await toExplanationCard(user);
      await user.type(screen.getByLabelText("Your answer"), "Something.");
      await user.click(screen.getByRole("button", { name: "Check my answer" }));
      expect(await screen.findByText("Not settled")).toBeTruthy();
      expect(screen.queryByText(/suggested/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "Good" }));
      expect((await (await screen.findByText(/card 4 of 4|Session complete/)).textContent)).toBeTruthy();
    });

    it("never calls the model for a short answer that string matching settles", async () => {
      const f = vi.fn() as unknown as typeof fetch;
      const { user } = await start({ store: await withJudge(f) });
      await user.type(await screen.findByLabelText("Your answer"), "mitochondria");
      await user.click(screen.getByRole("button", { name: "Check my answer" }));
      expect(await screen.findByText("Correct")).toBeTruthy();
      expect(f).not.toHaveBeenCalled();
      expect(within(document.body).queryByText(/LLM judge/)).toBeNull();
    });
  });
});
