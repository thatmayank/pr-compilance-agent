# TypeScript / Node.js Cheat Sheet

You know Java/Spring Boot. This maps every concept you'll see in this project to what you already know.

---

## 1. The Basics — Java ↔ TypeScript

### Variables

```java
// Java
String name = "hello";
final int count = 5;
List<String> items = new ArrayList<>();
```

```typescript
// TypeScript
let name: string = "hello";      // let = can change later
const count: number = 5;         // const = cannot change (like final)
const items: string[] = [];      // array

// TypeScript usually INFERS the type, so you can skip it:
const name = "hello";            // TS knows this is a string
const count = 5;                 // TS knows this is a number
```

**Rule of thumb:** Use `const` everywhere. Use `let` only if the value changes.

### Types You'll See in This Project

```typescript
string          // Java String
number          // Java int, long, double (JS has only one number type)
boolean         // Java boolean
any             // like Java Object — avoid it, means "I gave up on typing"
void            // same as Java void
null            // same as Java null
undefined       // doesn't exist in Java — means "not assigned yet"
```

### Null/Undefined — The Biggest Gotcha

```typescript
// In Java, you check: if (obj != null)
// In TypeScript, you check BOTH null and undefined:

if (value)              // false for: null, undefined, 0, "", false
if (value != null)      // false for: null AND undefined (loose equality)
if (value !== null)     // false for: null only (strict equality)
if (value !== undefined)// false for: undefined only

// The ?. operator (optional chaining) — VERY common in this project:
const name = user?.profile?.name;
// Same as: user != null && user.profile != null ? user.profile.name : undefined

// The ?? operator (nullish coalescing):
const port = config.port ?? 3000;
// Same as: config.port != null ? config.port : 3000
```

---

## 2. Interfaces and Types — Like Java Interfaces but Better

```java
// Java
public class User {
    private String name;
    private int age;
    // + constructor, getters, setters, toString, equals, hashCode...
}
```

```typescript
// TypeScript — this replaces ALL of that Java boilerplate
interface User {
  name: string;
  age: number;
  email?: string;     // ? means optional (might be undefined)
}

// Creating an object — no "new" keyword, no constructor:
const user: User = { name: "Alice", age: 30 };

// You'll see this pattern everywhere in this project:
interface DiffFile {
  path: string;
  status: "added" | "modified" | "deleted";  // union type = enum alternative
  linesAdded: number;
  isBinary: boolean;
}
```

**Key difference from Java:** Interfaces in TypeScript are just shapes — there's no class that "implements" them for data objects. You just create objects that match the shape.

---

## 3. Functions

```java
// Java
public String greet(String name) {
    return "Hello " + name;
}
```

```typescript
// TypeScript — three ways you'll see:

// 1. Regular function
function greet(name: string): string {
  return "Hello " + name;
}

// 2. Arrow function (used everywhere in this project)
const greet = (name: string): string => {
  return "Hello " + name;
};

// 3. Arrow function — short form (implicit return)
const greet = (name: string): string => "Hello " + name;

// Arrow functions inside callbacks (you'll see this a LOT):
const names = users.map((u) => u.name);          // Java: users.stream().map(u -> u.name)
const admins = users.filter((u) => u.isAdmin);    // Java: users.stream().filter(u -> u.isAdmin)
```

---

## 4. Async/Await — The Most Important Concept

This project is 90% async code (API calls, database queries). In Java you'd use threads or CompletableFuture. In Node.js, everything uses async/await.

```java
// Java (Spring)
@Async
public CompletableFuture<User> getUser(String id) {
    User user = restTemplate.getForObject("/users/" + id, User.class);
    return CompletableFuture.completedFuture(user);
}
```

```typescript
// TypeScript — much simpler
async function getUser(id: string): Promise<User> {
  const response = await fetch(`/users/${id}`);   // waits here, doesn't block
  const user = await response.json();              // waits here too
  return user;
}

// Calling it:
const user = await getUser("123");     // must be inside an async function
```

**The rules:**
- `async` before a function = "this function returns a Promise"
- `await` before a call = "wait for this to finish before continuing"
- `await` can ONLY be used inside an `async` function
- If you forget `await`, you get a Promise object instead of the actual value (common bug!)

### Parallel Execution — You'll See This Everywhere

```typescript
// BAD — sequential, slow (each waits for the previous one)
const ticket = await jira.getTicket(key);
const diff = await bitbucket.getDiff(prId);
const owners = await bitbucket.getFileContent("CODEOWNERS");

// GOOD — parallel, fast (all three run at the same time)
const [ticket, diff, owners] = await Promise.all([
  jira.getTicket(key),
  bitbucket.getDiff(prId),
  bitbucket.getFileContent("CODEOWNERS"),
]);

// BEST — parallel + fault-tolerant (one failure doesn't kill the others)
// This is what our project uses:
const [ticketResult, diffResult, ownersResult] = await Promise.allSettled([
  jira.getTicket(key),
  bitbucket.getDiff(prId),
  bitbucket.getFileContent("CODEOWNERS"),
]);

// Each result is either { status: "fulfilled", value: ... }
//                    or { status: "rejected", reason: ... }
const ticket = ticketResult.status === "fulfilled" ? ticketResult.value : null;
const diff = diffResult.status === "fulfilled" ? diffResult.value : null;
```

---

## 5. Error Handling

```java
// Java
try {
    User user = service.getUser(id);
} catch (UserNotFoundException e) {
    logger.error("Not found", e);
} finally {
    cleanup();
}
```

```typescript
// TypeScript — almost identical, but no typed exceptions
try {
  const user = await service.getUser(id);
} catch (error: any) {        // 'any' because JS errors can be anything
  console.error("Not found:", error.message);
  // or: logger.error("Not found:", error);
} finally {
  cleanup();
}

// Common pattern in this project — catch and continue with fallback:
let ticket: JiraTicket | null = null;
try {
  ticket = await ctx.jira.getTicket(key);
} catch (e) {
  ctx.logger.warn(`Jira fetch failed for ${key}, continuing without ticket`);
}
// Code continues even if Jira is down
```

---

## 6. Classes — For API Clients

```java
// Java
@Service
public class BitbucketService {
    private final String baseUrl;
    private final RestTemplate restTemplate;

    @Autowired
    public BitbucketService(@Value("${bitbucket.url}") String baseUrl) {
        this.baseUrl = baseUrl;
        this.restTemplate = new RestTemplate();
    }

    public PR getPR(int id) { ... }
}
```

```typescript
// TypeScript — similar but no annotations, no DI framework
export class BitbucketClientImpl implements BitbucketClient {
  private baseUrl: string;
  private authHeader: string;

  constructor(config: AppConfig["integrations"]["bitbucket"]) {
    this.baseUrl = config.base_url;
    this.authHeader = "Basic " + Buffer.from(
      `${config.auth.username}:${config.auth.password}`
    ).toString("base64");
  }

  async getPR(repoFullName: string, prId: number): Promise<BitbucketPR> {
    return this.request("GET", `/repositories/${repoFullName}/pullrequests/${prId}`);
  }

  private async request(method: string, path: string, body?: any): Promise<any> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: this.authHeader, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`API ${method} ${path} failed: ${res.status}`);
    return res.json();
  }
}

// No @Autowired — we just create it manually in server.ts:
const bitbucket = new BitbucketClientImpl(config.integrations.bitbucket);
```

**Key difference:** No dependency injection framework. We create all instances in `server.ts` and pass them around in `SharedContext`. It's like Spring's `@Configuration` class but just a plain object.

---

## 7. Imports/Exports — Like Java's import but with Files

```java
// Java — import by class name from a package
import com.app.service.UserService;
```

```typescript
// TypeScript — import by name from a FILE PATH

// Named export (multiple things per file):
// In file: src/config/index.ts
export function loadConfig(path: string): AppConfig { ... }
export function loadLanguagePlugins(): Record<string, LanguagePlugin> { ... }

// Importing:
import { loadConfig, loadLanguagePlugins } from "./config/index";
// or shorthand (index.ts is auto-resolved):
import { loadConfig, loadLanguagePlugins } from "./config";

// Default export (one main thing per file):
// In file: src/integrations/bitbucket/client.ts
export default class BitbucketClientImpl { ... }

// Importing:
import BitbucketClientImpl from "./integrations/bitbucket/client";

// Import everything:
import * as crypto from "crypto";    // like Java: import java.security.*
```

---

## 8. Common Patterns You'll See

### Template Strings (backticks)

```typescript
// Java: String.format("Hello %s, you have %d PRs", name, count)
// TypeScript:
const msg = `Hello ${name}, you have ${count} PRs`;

// Multi-line strings (very common for building prompts):
const prompt = `
  You are an AI agent.
  The ticket key is ${ticketKey}.
  The diff has ${diff.totalLines} lines.
`;
```

### Destructuring — Unpacking Objects

```typescript
// Instead of:
const name = user.name;
const age = user.age;

// You write:
const { name, age } = user;

// Works with function parameters too:
function handlePR({ id, title, author }: BitbucketPR) {
  console.log(`PR #${id} by ${author.display_name}: ${title}`);
}

// Array destructuring:
const [first, second, third] = myArray;
```

### Spread Operator (...)

```typescript
// Copy + extend an object:
const updated = { ...original, title: "new title" };
// Like Java: new User(original.name, original.age, "new title")

// Copy + extend an array:
const all = [...existing, newItem];
// Like Java: new ArrayList<>(existing); all.add(newItem);
```

### Map, Filter, Reduce — Array Operations

```typescript
// Java streams → TypeScript array methods

// .map() = transform each item
const names = users.map((u) => u.name);
// Java: users.stream().map(User::getName).collect(toList())

// .filter() = keep items matching condition
const active = users.filter((u) => u.isActive);
// Java: users.stream().filter(User::isActive).collect(toList())

// .find() = get first matching item (or undefined)
const admin = users.find((u) => u.role === "admin");
// Java: users.stream().filter(u -> u.role.equals("admin")).findFirst()

// .some() = any match?
const hasAdmin = users.some((u) => u.role === "admin");
// Java: users.stream().anyMatch(u -> u.role.equals("admin"))

// .reduce() = aggregate
const total = numbers.reduce((sum, n) => sum + n, 0);
// Java: numbers.stream().reduce(0, Integer::sum)

// Chaining (very common):
const result = files
  .filter((f) => !f.isGenerated && !f.isBinary)
  .map((f) => `${f.path} (+${f.linesAdded})`)
  .join("\n");
```

### Record Type — Like Java's Map<String, Something>

```typescript
// Java: Map<String, LanguagePlugin>
// TypeScript:
const plugins: Record<string, LanguagePlugin> = {
  java: { extensions: [".java"], ... },
  typescript: { extensions: [".ts"], ... },
};

// Accessing:
const javaPlugin = plugins["java"];     // or plugins.java
```

---

## 9. Node.js Specifics

### fetch() — HTTP Calls (Like Java's RestTemplate/WebClient)

```typescript
// GET request:
const res = await fetch("https://api.example.com/data");
const data = await res.json();    // parse JSON body

// POST request:
const res = await fetch("https://api.example.com/data", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: "Bearer xxx" },
  body: JSON.stringify({ name: "test" }),   // must stringify objects
});

// Check for errors (fetch does NOT throw on 4xx/5xx!):
if (!res.ok) {
  throw new Error(`Request failed: ${res.status}`);
}
```

**Important gotcha:** `fetch()` does NOT throw errors for 404, 500, etc. It only throws for network failures. Always check `res.ok`.

### JSON.stringify / JSON.parse

```typescript
// Object → JSON string (like Java's ObjectMapper.writeValueAsString)
const json = JSON.stringify({ name: "test", count: 5 });
// → '{"name":"test","count":5}'

// JSON string → Object (like Java's ObjectMapper.readValue)
const obj = JSON.parse('{"name":"test"}');
// → { name: "test" }

// Common pattern when calling Claude (response might have markdown fences):
const text = response.content[0].text;
const clean = text.replace(/```json|```/g, "").trim();
const parsed = JSON.parse(clean);
```

### Buffer — For Encoding (Like Java's Base64)

```typescript
// Base64 encode (for Basic Auth):
const encoded = Buffer.from("username:password").toString("base64");
// Java equivalent: Base64.getEncoder().encodeToString("username:password".getBytes())
```

### process.env — Environment Variables

```typescript
// Java: System.getenv("MY_VAR")
// Node:
const apiKey = process.env.ANTHROPIC_API_KEY;    // string | undefined
const port = parseInt(process.env.PORT || "3000");
```

---

## 10. Project-Specific Patterns

### SharedContext — Our Dependency Injection

```typescript
// Instead of Spring's @Autowired, we pass everything in one object:
interface SharedContext {
  config: AppConfig;
  bitbucket: BitbucketClient;
  jira: JiraClient;
  // ... all clients + db + es + logger
}

// Created once in server.ts:
const ctx: SharedContext = { config, bitbucket, jira, datadog, ... };

// Passed to every handler:
async function handlePRAuthorJob(job: Job, ctx: SharedContext) {
  const ticket = await ctx.jira.getTicket(key);    // use any client via ctx
  await ctx.db.query("SELECT ...");                 // use DB via ctx
  ctx.logger.info("done");                          // use logger via ctx
}
```

### Fastify — Our Web Framework (Like Spring MVC)

```typescript
// Java Spring:
// @GetMapping("/health")
// public ResponseEntity<Map> health() { return ResponseEntity.ok(Map.of("status", "ok")); }

// Fastify:
app.get("/health", async (req, reply) => {
  return { status: "ok" };    // auto-serialized to JSON (like @ResponseBody)
});

app.post("/webhooks/bitbucket", async (req, reply) => {
  const event = req.headers["x-event-key"];   // read header
  const payload = req.body;                    // read JSON body (auto-parsed)
  return reply.code(200).send({ received: event });
});
```

### BullMQ — Our Job Queue (Like Spring's @Async + RabbitMQ)

```typescript
// Adding a job (like sending a message to a queue):
await queue.add("pr-author", { action: "auto_populate", pr: data }, {
  attempts: 3,                                // retry 3 times on failure
  backoff: { type: "exponential", delay: 5000 }, // wait between retries
});

// Processing a job (like a @RabbitListener):
new Worker("pr-author", async (job) => {
  const { action, pr } = job.data;          // read the job payload
  job.log("Processing...");                  // log (visible in BullMQ dashboard)
  // ... do work ...
}, { connection: redis, concurrency: 5 });   // process 5 jobs in parallel
```

### mysql2 — Database (Like Spring JPA but Raw SQL)

```typescript
// No JPA/Hibernate — we write raw SQL with parameterized queries:

// SELECT
const [rows] = await ctx.db.query(
  "SELECT * FROM pr_records WHERE repo_slug = ? AND pr_id = ?",
  [repoSlug, prId]     // parameters (prevents SQL injection)
);
const record = (rows as any[])[0];    // first row

// INSERT
await ctx.db.query(
  "INSERT INTO pr_records (repo_slug, pr_id, title) VALUES (?, ?, ?)",
  [repoSlug, prId, title]
);

// UPSERT (INSERT or UPDATE if exists)
await ctx.db.query(
  `INSERT INTO pr_records (repo_slug, pr_id, title)
   VALUES (?, ?, ?)
   ON DUPLICATE KEY UPDATE title = VALUES(title)`,
  [repoSlug, prId, title]
);
```

**Key difference from JPA:** No entity classes, no repositories with magic method names. Just SQL strings with `?` placeholders. The `[rows]` destructuring is because mysql2 returns `[rows, metadata]`.

---

## 11. Quick Reference — "How Do I..."

| I want to... | Java | TypeScript |
|---|---|---|
| Print to console | `System.out.println(x)` | `console.log(x)` |
| Format a string | `String.format("Hi %s", name)` | `` `Hi ${name}` `` |
| Check null | `if (x != null)` | `if (x != null)` or `if (x)` |
| Create a list | `new ArrayList<>()` | `[]` |
| Create a map | `new HashMap<>()` | `{}` or `new Map()` |
| Read a file | `Files.readString(path)` | `fs.readFileSync(path, "utf-8")` |
| HTTP GET | `restTemplate.getForObject(url)` | `await fetch(url)` |
| Parse JSON | `objectMapper.readValue(json)` | `JSON.parse(json)` |
| Sleep | `Thread.sleep(5000)` | `await new Promise(r => setTimeout(r, 5000))` |
| Get current time | `Instant.now()` | `new Date()` |
| Regex match | `Pattern.compile(regex).matcher(s)` | `s.match(/regex/)` |
| Log | `logger.info("msg")` | `ctx.logger.info("msg")` |
| Throw error | `throw new RuntimeException("msg")` | `throw new Error("msg")` |
| Run parallel | `CompletableFuture.allOf(...)` | `await Promise.all([...])` |
| Loop with index | `for (int i = 0; ...)` | `for (let i = 0; ...)` or `arr.forEach((item, i) => ...)` |

---

## 12. Common Mistakes (and What the Error Looks Like)

**Forgot `await`:**
```
// You wrote:
const data = fetch(url);
console.log(data.name);  // ERROR: Cannot read property 'name' of Promise

// Fix: add await
const data = await fetch(url).then(r => r.json());
```

**Used `==` instead of `===`:**
```typescript
// == does type coercion (weird behavior)
0 == ""      // true (!)
null == undefined  // true

// === does strict comparison (always use this)
0 === ""     // false
null === undefined  // false
```

**Forgot to parse response body:**
```typescript
// fetch returns a Response object, not the data directly
const res = await fetch(url);
console.log(res.name);      // undefined! res is a Response object

// Fix: parse the body
const data = await res.json();
console.log(data.name);     // works
```

**Object is possibly undefined:**
```typescript
// TypeScript error: Object is possibly 'undefined'
const name = user.profile.name;

// Fix: optional chaining
const name = user?.profile?.name;

// Or: guard clause
if (!user?.profile) return;
const name = user.profile.name;
```
