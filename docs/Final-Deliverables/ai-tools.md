# AI Tools

## Application Integrations

The application manifest and runtime modules provide no evidence of an AI SDK, inference endpoint, model, prompt workflow, or AI-specific environment configuration.

The application uses the following integrations for non-AI functionality:

- **GREEN-API:** Handles WhatsApp OTP delivery.
- **Firebase Cloud Messaging (FCM):** Handles browser push notifications.
- **Sharp:** Handles image processing and optimization.

These are application integrations and are not AI tools.

[Dependency manifest](../package.json) · [Configuration validation](../src/config/env.validation.ts) · [WhatsApp sender](../src/modules/auth/whatsapp-otp.sender.ts) · [FCM sender](../src/modules/notifications/fcm-push.sender.ts) · [Image processing](../src/modules/media/image-processing.ts)

## AI-Assisted Development

The development team used AI-assisted tools to support the software development process, improve productivity, and assist with technical tasks.

| Tool | Purpose | Role in Development |
| --- | --- | --- |
| **ChatGPT (OpenAI)** | AI assistant for technical guidance, problem-solving, explanations, and development support. | Used to help understand technical concepts, discuss implementation approaches, troubleshoot issues, and assist with documentation and development-related tasks. |
| **Cursor** | AI-powered code editor and development assistant. | Used during project development to assist with code understanding, code generation, implementation, debugging, refactoring, and navigating the project codebase. |
| **OpenAI Codex** | AI coding agent. | Used to analyze the existing repository, prepare technical documentation, generate architecture and permission diagrams, add the notification ownership integration test, and perform project validation. |

### How AI Tools Supported Development

The AI-assisted tools supported the development workflow in several areas:

1. **Code Development:** Assisted with understanding existing code, implementing features, and generating code where appropriate.
2. **Debugging and Problem-Solving:** Helped investigate errors, understand issues, and explore possible solutions.
3. **Code Understanding:** Assisted in navigating the codebase and understanding relationships between different modules.
4. **Code Improvement:** Supported refactoring and identifying potential improvements in code structure and maintainability.
5. **Technical Documentation:** Assisted in preparing technical documentation, explaining system architecture, and creating diagrams.
6. **Testing Support:** Assisted in understanding test cases, preparing tests, and reviewing testing results.

### Important Notes

- ChatGPT and Cursor were used as development assistance tools, not as AI services integrated into the application's runtime.
- OpenAI Codex contributed specifically to the technical documentation and validation work described above.
- AI-generated suggestions and code were subject to developer review and verification.
- The application does not currently have a verified runtime AI integration.

## Summary

ChatGPT, Cursor, and OpenAI Codex supported different aspects of the software development process, including technical guidance, coding assistance, debugging, testing, and documentation.

These tools helped improve development productivity while the actual application functionality remains based on its implemented backend, frontend, database, and external service integrations.