// Starts the mock API server for a test file. Import it, for its side effect, in each file whose code sends
// requests. It is not a global setup file, because loading the handlers costs every test file CPU and memory.
import { server } from './server';

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
