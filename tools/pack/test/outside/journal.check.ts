import { testJournal } from "@sanguine.build/testing/journal";

import { newMemoryClients, openMemoryJournal } from "./journal.ts";

testJournal({
  newStore: async () => {
    const journal = openMemoryJournal();

    const clients = newMemoryClients();

    return { open: async () => journal, clients: async () => clients, close: async () => {} };
  },
});
