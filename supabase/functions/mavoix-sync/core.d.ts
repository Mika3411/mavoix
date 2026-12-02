export declare const MAX_ITEM: number;
export declare function hash(value: string): Promise<string>;
export declare function createHandler(
  rpc: (action: string, body: any, client: string) => Promise<any>
): (req: Request) => Promise<Response>;
