declare module "node:sqlite" {
  type Value = null | number | bigint | string | Uint8Array;
  type Row = Record<string, Value>;

  interface Statement {
    iterate(...params: Value[]): IterableIterator<Row>;
    all(...params: Value[]): Row[];
    get(...params: Value[]): Row | undefined;
    run(...params: Value[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  }

  export class DatabaseSync {
    constructor(path: string, options?: { readOnly?: boolean });
    exec(sql: string): void;
    function(name: string, options: { deterministic?: boolean }, callback: (...args: Value[]) => Value): void;
    prepare(sql: string): Statement;
    close(): void;
  }
}
