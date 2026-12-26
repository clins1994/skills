import { toParts } from "../.runtime/packages/mcp/dist/domain/dates.js";
import { Session } from "../.runtime/packages/mcp/dist/client/http/session.js";
import { HttpJobcanClient } from "../.runtime/packages/mcp/dist/client/http/http-client.js";
import { parseClockEditPage } from "../.runtime/packages/mcp/dist/client/http/parsers.js";

export function createClients(auth, transport = fetch) {
  let signedIn = false;
  const session = new Session({ fetch: sessionFetch });
  class Client extends HttpJobcanClient {
    async listAttendanceSpots(date) {
      const { year, month, day } = toParts(date);
      const page = await this.page(
        `/employee/adit/modify?year=${year}&month=${month}&day=${day}`,
      );
      return parseClockEditPage(page.body).spots;
    }
  }
  const open = (allowWrites) =>
    new Client({
      session: allowWrites
        ? new Session({ allowWrites, jar: session.jar, fetch: sessionFetch })
        : session,
      getCredentials: async () => {
        if (signedIn) throw Error();
        signedIn = true;
        return auth;
      },
    });
  function sessionFetch(url, options) {
    return transport(url, { ...options, signal: AbortSignal.timeout(15000) });
  }
  return open;
}
