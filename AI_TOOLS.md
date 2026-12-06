# AI Tools

## Application Integrations

The application manifest and runtime modules provide no evidence of an AI SDK, inference endpoint, model, prompt workflow, or AI-specific environment configuration.

The application uses the following integrations for non-AI functionality:

- **GREEN-API:** Handles WhatsApp OTP delivery.
- **Firebase Cloud Messaging (FCM):** Handles browser push notifications.
- **Sharp:** Handles image processing and optimization.

These are application integrations and are not AI tools.

[Dependency manifest](package.json) · [Configuration validation](project/src/config/env.validation.ts) · [WhatsApp sender](project/src/modules/auth/services/whatsapp-otp.sender.ts) · [FCM sender](project/src/modules/notifications/services/fcm-push.sender.ts) · [Image processing](project/src/modules/media/image-processing.ts)

## AI-Assisted Development

The development team used AI-powered tools and coding agents to support the software development process, improve productivity, and assist with different technical tasks throughout development.

| Tool | Purpose | Role in Development |
| --- | --- | --- |
| **ChatGPT (OpenAI)** | AI assistant for technical guidance, problem-solving, explanations, and development support. | Used to help understand technical concepts, discuss implementation approaches, troubleshoot issues, and assist with development-related tasks and documentation. |
| **Cursor** | AI-powered code editor and coding agent. | Used as an AI coding agent to understand the codebase, implement features, generate and modify code, debug issues, refactor code, write and improve tests, and support project development. |
| **OpenAI Codex** | AI-powered coding agent. | Used as an AI coding agent to understand the codebase, implement features, generate and modify code, debug issues, refactor code, write and improve tests, and support project development. |

### How AI Tools Supported Development

The AI-assisted tools supported the development workflow in several areas:

1. **Code Development:** Assisted with understanding existing code, implementing features, and generating or modifying code.
2. **Debugging and Problem-Solving:** Helped investigate errors, understand issues, and explore possible solutions.
3. **Code Understanding:** Assisted in navigating the codebase and understanding relationships between different modules.
4. **Code Improvement:** Supported refactoring and identifying potential improvements in code structure and maintainability.
5. **Testing Support:** Assisted in writing, reviewing, improving, and debugging automated tests.
6. **Technical Documentation:** Assisted in preparing technical documentation, explaining system architecture, and creating diagrams.
7. **Project Validation:** Helped review project configurations, investigate validation failures, and verify development results.

### Important Notes

- ChatGPT, Cursor, and OpenAI Codex were used as development assistance tools, not as AI services integrated into the application's runtime.
- Cursor and OpenAI Codex were both used as AI coding agents to assist with code development, implementation, debugging, testing, and code improvements.
- Both coding agents supported development tasks, while ChatGPT provided additional technical guidance, explanations, problem-solving, and documentation assistance.
- AI-generated suggestions and code were reviewed and verified by the developers.
- The application does not currently have a verified runtime AI integration.

## Summary

ChatGPT, Cursor, and OpenAI Codex supported the software development process through AI-assisted guidance, coding, implementation, debugging, testing, and documentation.

Cursor and OpenAI Codex were both used as AI coding agents to assist with the development and testing of the project. ChatGPT provided additional technical support and guidance.

These tools helped improve development productivity, while the actual application functionality remains based on its implemented backend, frontend, database, and external service integrations.