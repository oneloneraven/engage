declare module "cloudflare:workers" {
  export class DurableObject<Env = any> {
    constructor(ctx: any, env: Env);
    protected ctx: any;
    protected env: Env;
  }
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket & { serializeAttachment: (value: unknown) => void };
}

declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}

interface ResponseInit {
  webSocket?: WebSocket;
}
