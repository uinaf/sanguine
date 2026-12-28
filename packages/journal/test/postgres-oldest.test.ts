import { afterAll, beforeAll } from "vite-plus/test";

import "../../core/test/whole.ts";
import { tools } from "../../../tools/toolchain.ts";
import { type Cluster, startCluster } from "./cluster.ts";
import { postgresIn } from "./postgres-store.ts";
import { testSnapshots } from "./snapshot-suite.ts";
import { testJournal, testJournalPages } from "../../testing/src/suite.ts";

let cluster: Cluster;

beforeAll(async () => {
  cluster = await startCluster(tools.oldestPostgres);
});

afterAll(() => cluster.stop());

const adapter = postgresIn(() => cluster);

testJournal(adapter);

testJournalPages(adapter);

testSnapshots(adapter);
