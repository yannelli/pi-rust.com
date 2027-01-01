import type { APIRoute, GetStaticPaths } from 'astro';

/** The configuration schemas of pi-rust, synced from crates/pi-coding-agent/schemas. Each `$id` is its URL here. */
const schemas = import.meta.glob<string>('../../data/schemas/*.schema.json', { query: '?raw', import: 'default', eager: true });

export const getStaticPaths = (() =>
  Object.entries(schemas).map(([path, text]) => ({
    params: { name: path.split('/').pop()!.replace(/\.schema\.json$/, '') },
    props: { text },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  new Response(props.text as string, { headers: { 'Content-Type': 'application/schema+json' } });
