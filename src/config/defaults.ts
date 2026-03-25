import type { LanguagePlugin } from "../types.js";

export function getDefaultLanguagePlugins(): Record<string, LanguagePlugin> {
  return {
    java: {
      extensions: [".java"],
      framework: "spring-boot",
      linters: ["checkstyle", "spotbugs"],
      patterns_to_flag: [
        {
          name: "Raw SQL concatenation",
          regex: '"SELECT.*\\+|"INSERT.*\\+|"UPDATE.*\\+',
          severity: "critical",
          suggestion:
            "Use parameterized queries or JPA named queries to prevent SQL injection",
        },
        {
          name: "Field injection",
          regex: "@Autowired\\s+private",
          severity: "suggestion",
          suggestion:
            "Prefer constructor injection for better testability and explicit dependencies",
        },
        {
          name: "Empty catch block",
          regex: "catch\\s*\\([^)]+\\)\\s*\\{\\s*\\}",
          severity: "warning",
          suggestion: "Log the exception or rethrow — silent swallowing hides bugs",
        },
        {
          name: "System.out usage",
          regex: "System\\.out\\.print",
          severity: "warning",
          suggestion: "Use SLF4J logger instead of System.out",
        },
        {
          name: "Thread.sleep in production code",
          regex: "Thread\\.sleep",
          severity: "warning",
          exclude_paths: ["**/test/**", "**/*Test.java"],
          suggestion: "Avoid blocking threads — use async scheduling or reactive delays",
        },
      ],
      review_focus:
        "Transaction boundaries, REST input validation, exception handling, Redis cache key naming, DB migration safety.",
      test_expectations:
        "Unit tests for service layer (Mockito), integration tests for repository (@DataJpaTest), MockMvc for controllers.",
    },

    typescript: {
      extensions: [".ts", ".tsx"],
      framework: "angular",
      linters: ["eslint"],
      patterns_to_flag: [
        {
          name: "any type",
          regex: ":\\s*any[\\s;,)]",
          severity: "warning",
          suggestion: "Use proper TypeScript types — any bypasses all type checking",
        },
        {
          name: "console.log",
          regex: "console\\.log\\(",
          severity: "warning",
          exclude_paths: ["**/*.spec.ts", "**/*.test.ts"],
          suggestion: "Remove debug logging or use a structured logger",
        },
        {
          name: "Direct DOM manipulation",
          regex: "document\\.getElementById|document\\.querySelector",
          severity: "warning",
          suggestion: "Use framework abstractions (ViewChild, Renderer2) instead of direct DOM access",
        },
        {
          name: "Non-null assertion",
          regex: "\\w+!\\.",
          severity: "suggestion",
          suggestion: "Prefer optional chaining (?.) or explicit null checks over non-null assertions",
        },
      ],
      review_focus:
        "OnPush change detection, Observable cleanup (takeUntil/async pipe), lazy loading, proper typing, XSS prevention.",
      test_expectations:
        "Component tests with TestBed, service tests with HttpClientTestingModule.",
    },

    javascript: {
      extensions: [".js", ".jsx", ".mjs", ".cjs"],
      framework: "general",
      linters: ["eslint", "prettier"],
      patterns_to_flag: [
        {
          name: "var usage",
          regex: "\\bvar\\s+",
          severity: "suggestion",
          suggestion: "Use const or let — var has confusing hoisting semantics",
        },
        {
          name: "eval usage",
          regex: "\\beval\\s*\\(",
          severity: "critical",
          suggestion: "Never use eval — it enables code injection attacks",
        },
      ],
      review_focus:
        "Error handling, async/await over raw promises, no callback hell.",
      test_expectations: "Jest or Mocha tests for business logic.",
    },

    python: {
      extensions: [".py"],
      framework: "general",
      linters: ["ruff"],
      patterns_to_flag: [
        {
          name: "Bare except",
          regex: "except:",
          severity: "warning",
          suggestion: "Catch specific exceptions to avoid swallowing unexpected errors",
        },
        {
          name: "Assert in production code",
          regex: "^assert\\s",
          severity: "warning",
          exclude_paths: ["**/test_*", "**/tests/**", "**/*_test.py"],
          suggestion: "Use proper validation — assert is stripped when Python runs with -O",
        },
        {
          name: "Hardcoded credentials",
          regex: "password\\s*=\\s*['\"][^'\"]+['\"]",
          severity: "critical",
          suggestion: "Use environment variables or a secrets manager",
        },
      ],
      review_focus:
        "Type hints, proper exception handling, no mutable default arguments.",
      test_expectations:
        "Pytest with fixtures, minimum coverage maintained.",
    },

    sql: {
      extensions: [".sql"],
      framework: "mysql",
      linters: ["sqlfluff"],
      patterns_to_flag: [
        {
          name: "DROP TABLE/COLUMN",
          regex: "DROP\\s+(TABLE|COLUMN)",
          severity: "critical",
          suggestion: "Destructive migration — ensure a backup exists and migration is reversible",
        },
        {
          name: "ALTER TABLE",
          regex: "ALTER\\s+TABLE",
          severity: "warning",
          suggestion:
            "Ensure migration is reversible. Consider pt-online-schema-change for large tables.",
        },
        {
          name: "TRUNCATE TABLE",
          regex: "TRUNCATE\\s+TABLE",
          severity: "critical",
          suggestion: "Data loss risk — require explicit approval before merge",
        },
      ],
      review_focus:
        "Reversibility, table lock risk on large datasets, index coverage, data loss risk.",
      test_expectations:
        "Migration tested on staging with representative data volume.",
    },

    yaml_config: {
      extensions: [".yml", ".yaml"],
      framework: "devtron/k8s",
      linters: [],
      patterns_to_flag: [
        {
          name: "Hardcoded secret",
          regex: "password:|secret:|api_key:|token:",
          severity: "critical",
          suggestion:
            "Use Kubernetes secrets or Devtron secret management instead of inline credentials",
        },
        {
          name: "Latest tag",
          regex: "image:.*:latest",
          severity: "warning",
          suggestion: "Pin to a specific image tag for reproducible deployments",
        },
        {
          name: "No resource limits",
          regex: "containers:\\s*\\n(?!.*resources:)",
          severity: "warning",
          suggestion: "Set CPU/memory requests and limits to prevent resource starvation",
        },
      ],
      review_focus:
        "Resource limits, health probes, no hardcoded env values, specific image tags.",
      test_expectations: "Helm lint / kubeval validation.",
    },

    css: {
      extensions: [".css", ".scss", ".less"],
      framework: "general",
      linters: ["stylelint"],
      patterns_to_flag: [
        {
          name: "!important",
          regex: "!important",
          severity: "suggestion",
          suggestion:
            "Avoid !important — use specificity or refactor selectors instead",
        },
        {
          name: "Magic numbers",
          regex: ":\\s*\\d{3,}px",
          severity: "suggestion",
          suggestion: "Extract large pixel values into CSS custom properties or design tokens",
        },
      ],
      review_focus:
        "Responsive design, accessibility, consistent naming conventions (BEM or equivalent).",
      test_expectations:
        "Visual regression tests for critical UI.",
    },
  };
}
