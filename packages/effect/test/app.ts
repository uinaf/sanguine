import { registerHooks } from "node:module";

registerHooks({
  resolve: (name, context, next) =>
    next(name === "effect" ? (process.env["EFFECT"] ?? name) : name, context),
});

const { serve } = await import("./serve.ts");

const [port, how] = process.argv.slice(2);

serve(port, how);
