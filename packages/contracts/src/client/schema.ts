export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness probe */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Readiness probe */
        get: operations["getReady"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/content/release": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The current content release and the address of its file index */
        get: operations["getContentRelease"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{type}/{id}/actions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Skip the lesson of a kanji the learner knows; a repeat gives the same answer. 409 once it was started in a lesson */
        post: operations["itemAction"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The signed-in learner: profile, settings, entitlements and the content release */
        get: operations["getMe"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Change settings, goal and timezone */
        patch: operations["updateSettings"];
        trace?: never;
    };
    "/v1/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Plan and start a study session; the same Idempotency-Key returns the same session */
        post: operations["startSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A session of the signed-in learner: its plan and progress */
        get: operations["getSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/answers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Grade and save answers; each key is saved once. 410 from 28 days after the start */
        post: operations["submitAnswers"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Finish a session and get its summary; a repeat returns the stored one */
        post: operations["completeSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        AnswerOutcome: {
            accepted: string[];
            correct: boolean;
            exerciseId: string;
            idempotencyKey: string;
            /** Format: date-time */
            reviewAt: string;
            /** @enum {string} */
            stage: "new" | "learning" | "young" | "mature" | "strong" | "mastered";
            /** @constant */
            status: "recorded";
        } | {
            accepted: string[];
            correct: boolean;
            exerciseId: string;
            idempotencyKey: string;
            /** Format: date-time */
            reviewAt: string;
            /** @enum {string} */
            stage: "new" | "learning" | "young" | "mature" | "strong" | "mastered";
            /** @constant */
            status: "duplicate";
        } | {
            exerciseId: string;
            idempotencyKey: string;
            /** @enum {string} */
            reason: "unknown_exercise" | "key_reused";
            /** @constant */
            status: "rejected";
        };
        CompleteSessionResult: {
            /** Format: date-time */
            completedAt: string;
            summary: components["schemas"]["SessionSummary"];
        };
        ContentRelease: {
            indexUrl: string;
            semver: string;
        };
        ExerciseProgress: {
            answers: number;
            correct: boolean;
            firstTryCorrect: boolean;
        };
        ExerciseSpec: {
            /** @constant */
            input: "choice";
            readonly key: {
                correctOptionId: string;
                /** @constant */
                kind: "choice";
            };
            readonly options: {
                id: string;
                /** @enum {string} */
                relation: "correct" | "random";
                text: string;
            }[];
            readonly prompt: {
                text: string;
            };
            /** @constant */
            type: "E1";
            /** @constant */
            version: 1;
        } | {
            /** @constant */
            input: "typed";
            readonly key: {
                readonly accept: string[];
                /** @constant */
                kind: "meaning";
                readonly rejects?: string[];
            };
            readonly prompt: {
                text: string;
            };
            /** @constant */
            type: "E1";
            /** @constant */
            version: 1;
        } | {
            /** @constant */
            input: "typed";
            readonly key: {
                readonly accept: string[];
                readonly altValid?: string[];
                /** @constant */
                kind: "reading";
            };
            readonly prompt: {
                gloss?: string;
                text: string;
            };
            /** @constant */
            type: "E4";
            /** @constant */
            version: 1;
        } | {
            /** @constant */
            input: "choice";
            readonly key: {
                correctOptionId: string;
                /** @constant */
                kind: "choice";
            };
            readonly options: {
                id: string;
                /** @enum {string} */
                relation: "correct" | "random";
                text: string;
            }[];
            readonly prompt: {
                reading?: string;
                text: string;
            };
            /** @constant */
            type: "E5";
            /** @constant */
            version: 1;
        } | {
            /** @constant */
            input: "typed";
            readonly key: {
                readonly accept: string[];
                /** @constant */
                kind: "meaning";
                readonly rejects?: string[];
            };
            readonly prompt: {
                reading?: string;
                text: string;
            };
            /** @constant */
            type: "E5";
            /** @constant */
            version: 1;
        };
        Health: {
            /** @constant */
            status: "ok";
        };
        ItemAction: {
            /** @enum {string} */
            action: "known";
        };
        ItemActionResult: {
            /** @constant */
            status: "known";
        };
        LessonCard: {
            kanji: string;
            keyword: string;
            readonly meanings: string[];
            readonly readings: {
                kana: string;
                /** @enum {string} */
                kind: "on" | "kun";
                okurigana: string | null;
            }[];
            readonly words: {
                gloss: string;
                reading: string;
                text: string;
            }[];
        };
        LessonPlace: {
            number: number;
            position: number;
            size: number;
        };
        Me: {
            entitlements: string[];
            onboarded: boolean;
            release: {
                semver: string;
            };
            settings: components["schemas"]["UserSettings"];
            user: components["schemas"]["UserProfile"];
        };
        PendingSchedule: {
            dayStartHour: number;
            /** Format: date-time */
            effectiveFrom: string;
            timezone: string;
        };
        Problem: {
            detail: string;
            errors?: {
                message: string;
                path: string;
            }[];
            instance: string;
            requestId: string;
            status: number;
            title: string;
            type: string;
        };
        Ready: {
            checks: {
                [key: string]: "up" | "down";
            };
            release: {
                semver: string;
            };
            /** @enum {string} */
            status: "ready" | "not_ready";
        };
        Session: {
            completedAt: string | null;
            /** Format: uuid */
            id: string;
            items: components["schemas"]["SessionItem"][];
            /** @enum {string} */
            mode: "daily";
            order?: string[];
            progress: {
                [key: string]: components["schemas"]["ExerciseProgress"];
            };
            /** Format: date-time */
            startedAt: string;
            /** @enum {string} */
            status: "active" | "completed" | "expired";
        };
        SessionExercise: {
            id: string;
            spec: components["schemas"]["ExerciseSpec"];
        };
        SessionItem: {
            exercises: components["schemas"]["SessionExercise"][];
            /** @enum {string} */
            facet: "meaning" | "context" | "word_meaning";
            graduated?: boolean;
            itemId: string;
            /** @enum {string} */
            itemType: "kanji" | "word";
            lesson?: components["schemas"]["LessonPlace"];
            lessonCard: components["schemas"]["LessonCard"] | null;
            /** @enum {string} */
            reason: "DUE" | "OVERDUE" | "RETEACH" | "NEW" | "CONTEXT_UNLOCK";
            recall?: number | null;
            wordCard?: components["schemas"]["WordCard"];
        };
        SessionSummary: {
            answers: number;
            exercisesAnswered: number;
            firstTryCorrect: number;
            items: {
                /** @enum {string} */
                facet: "meaning" | "context" | "word_meaning";
                itemId: string;
                /** @enum {string} */
                itemType: "kanji" | "word";
                reviewAt: string | null;
            }[];
            kanjiGraduated: number;
            kanjiSkipped: number;
            kanjiStarted: number;
            wordsStarted: number;
        };
        StartSession: {
            budgetMinutes?: number;
            /** @constant */
            mode: "daily";
        };
        StartSessionResult: {
            nextReviewAt: string | null;
            session: components["schemas"]["Session"] | null;
        };
        SubmitAnswers: {
            answers: components["schemas"]["SubmittedAnswer"][];
        };
        SubmitAnswersResult: {
            answers: components["schemas"]["AnswerOutcome"][];
        };
        SubmittedAnswer: {
            attempt: number;
            exerciseId: string;
            hints: number;
            idempotencyKey: string;
            latencyMs: number;
            /** Format: date-time */
            occurredAt: string;
            repeat?: boolean;
            response: {
                /** @constant */
                kind: "text";
                text: string;
            } | {
                /** @constant */
                kind: "choice";
                optionId: string;
            } | {
                /** @constant */
                kind: "dont_know";
            };
        };
        UpdateSettings: {
            /** @constant */
            completeOnboarding?: true;
            dailyGoal?: 5 | 10 | 20 | "clear-all-due";
            dayStartHour?: number;
            desiredRetention?: number;
            newPerDayMax?: number;
            reminders?: {
                [key: string]: unknown;
            };
            timezone?: string;
            /** @enum {string} */
            track?: "default" | "jlpt" | "kyoiku";
            ui?: {
                [key: string]: unknown;
            };
        };
        UpdateSettingsResult: {
            onboarded: boolean;
            pendingSchedule: components["schemas"]["PendingSchedule"] | null;
            settings: components["schemas"]["UserSettings"];
            user: components["schemas"]["UserProfile"];
        };
        UserProfile: {
            dayStartHour: number;
            displayName: string | null;
            email: string;
            /** Format: uuid */
            id: string;
            locale: string | null;
            timezone: string;
        };
        UserSettings: {
            dailyGoal: 5 | 10 | 20 | "clear-all-due";
            desiredRetention: number;
            newPerDayMax: number;
            reminders: {
                [key: string]: unknown;
            };
            /** @enum {string} */
            track: "default" | "jlpt" | "kyoiku";
            ui: {
                [key: string]: unknown;
            };
        };
        WordCard: {
            readonly kanji: {
                kanji: string;
                keyword: string;
            }[];
            readonly meanings: string[];
            reading: string;
            text: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Health"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    getReady: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Ready"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    getContentRelease: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ContentRelease"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    itemAction: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
            };
            path: {
                id: string;
                type: "kanji";
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ItemAction"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemActionResult"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    getMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    updateSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["UpdateSettings"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpdateSettingsResult"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    startSession: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["StartSession"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StartSessionResult"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    submitAnswers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SubmitAnswers"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubmitAnswersResult"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    completeSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CompleteSessionResult"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Error (RFC 9457 problem details) */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
}
