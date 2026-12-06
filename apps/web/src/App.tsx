/** App.tsx: the shell: navigation and the current screen. */
import { useState } from "react";
import { AddDecks } from "./components/AddDecks";
import { DeckPage } from "./components/DeckPage";
import { Decks } from "./components/Decks";
import { SettingsPage } from "./components/SettingsPage";
import { Study } from "./components/Study";

/** What the main area shows. */
type View = { kind: "decks" } | { kind: "deck"; id: string } | { kind: "study"; id: string } | { kind: "add" } | { kind: "settings" };

/** The whole app. `refreshKey` reloads lists after anything that changes what is stored. */
export function App() {
  const [view, setView] = useState<View>({ kind: "decks" });
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((k) => k + 1);
  const go = (v: View) => () => setView(v);
  const section = view.kind === "deck" || view.kind === "study" ? "decks" : view.kind;
  return (
    <div className="app">
      <header>
        <h1>Anneal</h1>
        <nav aria-label="Main">
          {([["decks", "My decks"], ["add", "Add decks"], ["settings", "Settings"]] as const).map(([k, label]) => (
            <button key={k} className={section === k ? "nav nav-active" : "nav"} aria-current={section === k ? "page" : undefined} onClick={go({ kind: k })}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {view.kind === "decks" && <Decks refreshKey={refreshKey} onAdd={go({ kind: "add" })} onOpen={(id) => setView({ kind: "deck", id })} onStudy={(id) => setView({ kind: "study", id })} />}
        {view.kind === "deck" && <DeckPage id={view.id} onBack={go({ kind: "decks" })} onStudy={() => setView({ kind: "study", id: view.id })} onRemoved={() => { refresh(); setView({ kind: "decks" }); }} />}
        {view.kind === "study" && <Study id={view.id} onDone={() => { refresh(); setView({ kind: "deck", id: view.id }); }} />}
        {view.kind === "add" && <AddDecks onChanged={refresh} />}
        {view.kind === "settings" && <SettingsPage onChanged={refresh} />}
      </main>
    </div>
  );
}
