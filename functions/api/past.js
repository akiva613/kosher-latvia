import { serve } from "./data.js";
export async function onRequestGet({ request, env }) {
  return serve("site:past", "/past-data.js", env, request);
}
