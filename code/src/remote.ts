import { z } from 'zod';
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info';

const stringCodec = { mode: 'strict' as const, typeSymbol: 'dsh-tracespace#json', create: () => z.string().max(20_000_000), jsonSchema: { type: 'string' } };
export const projectRemote = createTypertRemoteInfo({
  package: 'dsh-tracespace',
  methods: {
    'tracespace/exchange': {
      service: 'tracespace', invocation: { kind: 'direct' },
      parameters: [{ name: 'request', source: 'json', codec: stringCodec, strictCodec: stringCodec }],
      result: stringCodec,
      description: 'Read or change the local TraceSpace object workspace for an existing Session.',
    },
  },
}, z);
export const projectContribution = { package: 'dsh-tracespace', descriptors: projectRemote.descriptors };
