import type * as AppMap from "../AppMap";
import config from "../config";
import { objectId, optParameter, parameter } from "../parameter";

class Klass {
  constructor(public value: unknown) {}
}

const nullobj = Object.create(null) as Record<string, unknown>;
nullobj.foo = "bar";

const examples: [unknown, string, string, Partial<AppMap.Parameter>][] = [
  [42, "Number", "42", {}],
  [null, "object", "null", {}],
  ["bacon", "String", "'bacon'", {}],
  [{ foo: 42 }, "Object", "{ foo: 42 }", { properties: [{ name: "foo", class: "Number" }] }],
  [new Klass(42), "Klass", "Klass { value: 42 }", {}],
  [[], "Array", "[]", { size: 0 }],
  [[42, 43], "Array", "[ 42, 43 ]", { size: 2, items: [{ class: "Number" }] }],
  [
    [42, "foo", 43],
    "Array",
    "[ 42, 'foo', 43 ]",
    { size: 3, items: [{ class: "Number" }, { class: "String" }] },
  ],
  [[0, 1], "Array", "[ 0, 1 ]", { size: 2, items: [{ class: "Number" }] }],
  [["", "a"], "Array", "[ '', 'a' ]", { size: 2, items: [{ class: "String" }] }],
  [
    nullobj,
    "object",
    "[Object: null prototype] { foo: 'bar' }",
    { properties: [{ name: "foo", class: "String" }] },
  ],
];

describe(parameter, () => {
  it.each([...examples, [undefined, "undefined", "undefined", {}]])(
    "tranforms %s into an AppMap parameter",
    (original, klass, value, schema) =>
      expect(parameter(original)).toMatchObject({ class: klass, value, ...schema }),
  );
});

describe(optParameter, () => {
  it.each([...examples, [undefined, undefined, undefined, {}]])(
    "tranforms %s into an optional AppMap parameter",
    (original, klass, value, schema) => {
      if (klass) expect(optParameter(original)).toMatchObject({ class: klass, value, ...schema });
      else expect(optParameter(original)).toBeUndefined();
    },
  );
});

describe(objectId, () => {
  it("returns different id for different objects", () => {
    expect(objectId([])).not.toBe(objectId([]));
    expect(objectId({})).not.toBe(objectId({}));
  });

  it("returns same id for same objects", () => {
    const arr = [42];
    const obj = {};
    expect(objectId(arr)).toBe(objectId(arr));
    expect(objectId(obj)).toBe(objectId(obj));
    expect(objectId(null)).toBe(objectId(null));
  });

  it("returns the same id even if the object is modified", () => {
    const arr = [42];
    const obj: Record<string, unknown> = {};
    const ids = [objectId(arr), objectId(obj)];

    arr.push(43);
    obj.bar = "baz";

    expect([objectId(arr), objectId(obj)]).toStrictEqual(ids);
  });
});

describe(parameter, () => {
  it("transforms circular references", () => {
    class Circular {
      name?: string;
      favorite?: Circular;
      items?: Circular[];
    }

    const obj = new Object() as Circular;
    obj.name = "Selfish";

    obj.favorite = obj;
    expect(parameter(obj).class).toBe("Object");

    obj.items = [obj];
    expect(parameter(obj).class).toBe("Object");
  });

  it("describes an object referenced from several places in each of them", () => {
    const shared = { foo: 42 };
    const schema = [{ name: "foo", class: "Number" }];
    expect(parameter({ x: shared, y: shared })).toMatchObject({
      properties: [
        { name: "x", properties: schema },
        { name: "y", properties: schema },
      ],
    });
  });

  it('does not throw on "get" trap', () => {
    const sentinelValue = new Proxy(
      {},
      {
        get: () => {
          throw new Error(`don't call me`);
        },
      },
    );
    const result = parameter(sentinelValue);
    expect(result).toStrictEqual({
      class: "unknown",
      object_id: expect.any(Number), // eslint-disable-line @typescript-eslint/no-unsafe-assignment
      value: "{}",
    });
  });
});

describe(parameter, () => {
  it("truncates long values", () => {
    jest.replaceProperty(config(), "valueMaxLength", 20);
    // 1002 characters with the quotes
    expect(parameter("x".repeat(1000)).value).toBe(`'${"x".repeat(19)}... (982 more characters)`);
  });

  it("leaves values within the limit alone", () => {
    jest.replaceProperty(config(), "valueMaxLength", 20);
    expect(parameter("x".repeat(18)).value).toBe(`'${"x".repeat(18)}'`);
  });

  it("does not truncate if the marker would be longer than what it replaces", () => {
    jest.replaceProperty(config(), "valueMaxLength", 20);
    // 19 characters plus quotes is just over the limit
    expect(parameter("x".repeat(19)).value).toBe(`'${"x".repeat(19)}'`);
  });

  it("does not split surrogate pairs", () => {
    jest.replaceProperty(config(), "valueMaxLength", 4);
    // ' + 😀 + 😀 would be cut in the middle of the second emoji
    expect(parameter("😀".repeat(20)).value).toMatch(/^'😀\.\.\./);
  });

  it("does not truncate if the limit is 0", () => {
    jest.replaceProperty(config(), "valueMaxLength", 0);
    expect(parameter("x".repeat(5000)).value).toHaveLength(5002);
  });

  it("omits items of arrays with too many distinct item schemas", () => {
    const value = Array.from({ length: 11 }, (_, i) => ({ [`key${i}`]: i }));
    expect(parameter(value)).not.toHaveProperty("items");
    expect(parameter(value.slice(1))).toHaveProperty("items.length", 10);
  });

  it("lists the schema of a repeated object once", () => {
    const obj = { foo: 42 };
    expect(parameter([obj, obj]).items).toStrictEqual([
      { class: "Object", properties: [{ name: "foo", class: "Number" }] },
    ]);
  });
});
