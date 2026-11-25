import { ClientRequest, IncomingMessage, ServerResponse } from "node:http";
import { format, inspect, isDeepStrictEqual } from "node:util";
import { isPromise } from "node:util/types";

import type * as AppMap from "./AppMap";
import config from "./config";
import { pauseRecorder, resumeRecorder } from "./recorderControl";
import compactObject from "./util/compactObject";

export function parameter(value: unknown): AppMap.Parameter {
  if (isPromise(value)) return examinePromise(value);

  const schema: AppMap.ParameterSchema = parameterSchema(value);

  return compactObject({
    ...schema,
    value: stringify(value),
    size: value instanceof Array ? value.length : undefined,
    object_id: typeof value === "object" ? objectId(value) : undefined,
  });
}

const promises = new WeakMap<Promise<unknown>, AppMap.Parameter>();

function examinePromise(value: Promise<unknown>): AppMap.Parameter {
  const result = promises.get(value);
  if (result) return result;

  const param = {
    class: "Promise",
    value: "Promise { <pending> }",
    object_id: objectId(value),
  };
  value.then(
    (resolved) => {
      param.class = `Promise<${getClass(resolved)}>`;
      param.value = `Promise { ${stringify(resolved)} }`;
    },
    () => (param.value = "Promise { <rejected> }"),
  );

  promises.set(value, param);
  return param;
}

const kCustomInspect = Symbol("AppMap.customInspect");

export function setCustomInspect<T>(value: T, customInspect: (v: T) => string): T {
  if (value !== null && typeof value === "object" && !(kCustomInspect in value))
    Object.defineProperty(value, kCustomInspect, {
      value: customInspect,
      enumerable: false,
      writable: true,
    });
  return value;
}

function doInspect(value: unknown): string {
  if (typeof value === "object" && value && kCustomInspect in value)
    return (value as { [kCustomInspect]: (v: typeof value) => string })[kCustomInspect](value);
  return inspect(value, { depth: 1, customInspect: false });
}

function isReactElement(
  value: unknown,
): value is { $$typeof: symbol; type?: string | { name?: string } } {
  try {
    return (
      value !== null &&
      typeof value === "object" &&
      "$$typeof" in value &&
      typeof value.$$typeof === "symbol" &&
      String(value.$$typeof).includes("react")
    );
  } catch {
    return false;
  }
}

export function stringify(value: unknown): string {
  const maxLength = config().valueMaxLength;
  const result = formatValue(value);
  if (!maxLength || result.length <= maxLength) return result;
  // don't split a surrogate pair
  const cut = isHighSurrogate(result.charCodeAt(maxLength - 1)) ? maxLength - 1 : maxLength;
  const truncated = `${result.substring(0, cut)}... (${result.length - cut} more characters)`;
  // not worth it if the marker is longer than what it replaces
  return truncated.length < result.length ? truncated : result;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function formatValue(value: unknown): string {
  if (value instanceof IncomingMessage)
    return format("[IncomingMessage: %s %s]", value.method, value.url);
  if (value instanceof ClientRequest) return formatClientRequest(value);
  if (value instanceof ServerResponse)
    return format(
      "[ServerResponse: %s]",
      [value.statusCode, value.statusMessage].filter(Boolean).join(" "),
    );
  if (isReactElement(value)) {
    const type = value.type;
    const typeName = typeof type === "string" ? type : type?.name ?? "unknown";
    return `[React element ${typeName}]`;
  }
  // Pause recorder to prevent potential recursive calls by inspect()
  pauseRecorder();
  const result = doInspect(value);
  resumeRecorder();
  return result;
}

function formatClientRequest(value: ClientRequest): string {
  const result = ["[ClientRequest: "];
  if (value.method) result.push(value.method, " ");
  if (value.protocol) result.push(value.protocol, "//");
  if (value.host) result.push(value.host);
  if (value.path) result.push(value.path);
  result.push("]");
  return result.join("");
}

export function optParameter(value: unknown): AppMap.Parameter | undefined {
  if (value === undefined) return undefined;
  return parameter(value);
}

export function getClass(value: unknown): string {
  if (typeof value === "undefined") return "undefined";
  if (value === null || Object.getPrototypeOf(value) === null) return "object";

  // tRPC proxies the object and throws an error when its constructor is accessed.
  // "Error: Tried to access "$types.constructor" which is not available at runtime"
  // https://github.com/trpc/trpc/blob/774b75c7a9bdbde1a85741a8baa24be06ad3e207/packages/server/src/core/initTRPC.ts#L131
  try {
    return value.constructor.name;
  } catch {
    return "unknown";
  }
}

const defaultDepth = 5;

function parameterSchema(
  value: unknown,
  objectsSeen?: Set<object>,
  depth = defaultDepth,
): AppMap.ParameterSchema {
  const result: AppMap.ParameterSchema = { class: getClass(value) };

  if (depth <= 0) return result;

  // Handle circular references to prevent stack overflow. objectsSeen holds
  // the objects on the path from the root, so an object referenced from
  // several places (without a cycle) is still described in each of them.
  objectsSeen ??= new Set();
  if (value && typeof value === "object") {
    if (objectsSeen.has(value)) return result;
    objectsSeen.add(value);
  }

  if (value instanceof Array) {
    const items = itemsSchema(value, objectsSeen, depth - 1);
    if (items) result.items = items;
  } else if (isSimpleObject(value))
    result.properties = propertiesSchema(value, objectsSeen, depth - 1);
  if (value && typeof value === "object") objectsSeen.delete(value);
  return result;
}

function isSimpleObject(value: unknown): value is Record<string, unknown> {
  try {
    if (!(value && typeof value === "object")) return false;
    if (isReactElement(value)) return false;
    return Object.getPrototypeOf(value) === null || value.constructor === Object;
  } catch {
    return false;
  }
}

// Arrays with more distinct item schemas than this get no `items` at all;
// listing them all would bloat the AppMap without telling much.
const maxItemSchemas = 10;

function itemsSchema(
  value: unknown[],
  objectsSeen?: Set<object>,
  depth = defaultDepth,
): AppMap.ParameterSchema[] | undefined {
  const schemas: AppMap.ParameterSchema[] = [];
  for (const item of value) {
    const schema = parameterSchema(item, objectsSeen, depth);
    if (schemas.some((s) => isDeepStrictEqual(s, schema))) continue;
    if (schemas.length === maxItemSchemas) return;
    schemas.push(schema);
  }
  if (schemas.length > 0) return schemas;
}

function propertiesSchema(
  value: Record<string, unknown>,
  objectsSeen?: Set<object>,
  depth = defaultDepth,
): ({ name: string } & AppMap.ParameterSchema)[] {
  return Object.entries(value).map(([name, v]) => ({
    name,
    ...parameterSchema(v, objectsSeen, depth),
  }));
}

let nextId = 1;
let objectIds = new WeakMap<object, number>();

export function objectId(object: object | null): number {
  if (object === null) return 0;
  const id = objectIds.get(object) ?? nextId++;
  if (!objectIds.has(object)) objectIds.set(object, id);
  return id;
}

// for testing purposes
export function resetObjectIds() {
  nextId = 1;
  objectIds = new WeakMap();
}
