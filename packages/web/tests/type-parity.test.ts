/** Compile-time protocol parity: if the server's protocol.ts drifts from the
 *  web mirror, `pnpm -F @kerala28/web typecheck` (and this file's compilation
 *  under vitest) fails. @kerala28/server is a type-only devDep — only the two
 *  runtime constants are imported for value equality. */
import { expect, it } from 'vitest';
import { MAX_MSG_BYTES as SRV_MAX, PROTOCOL_VERSION as SRV_V } from '@kerala28/server/src/protocol';
import type {
  ClientMsg as SrvClientMsg,
  SeatInfo as SrvSeatInfo,
  ServerMsg as SrvServerMsg,
} from '@kerala28/server/src/protocol';
import { MAX_MSG_BYTES, PROTOCOL_VERSION } from '../src/protocol';
import type { ClientMsg, SeatInfo, ServerMsg } from '../src/protocol';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type _ServerMsgParity = Expect<Equal<ServerMsg, SrvServerMsg>>;
type _ClientMsgParity = Expect<Equal<ClientMsg, SrvClientMsg>>;
type _SeatInfoParity = Expect<Equal<SeatInfo, SrvSeatInfo>>;

it('protocol constants match the server', () => {
  expect(PROTOCOL_VERSION).toBe(SRV_V);
  expect(MAX_MSG_BYTES).toBe(SRV_MAX);
});
