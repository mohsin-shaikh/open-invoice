// The one thing used from the runtime's own module. Its full types would replace Node's.
declare module "cloudflare:workers" {
  export function waitUntil(promise: Promise<unknown>): void
}
