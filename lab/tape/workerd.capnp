using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .player)], sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")]);
const player :Workerd.Worker = (modules = [(name = "main", esModule = embed "workerd.js"), (name = "core.wasm", wasm = embed "core.wasm")], compatibilityDate = "2026-06-01");
