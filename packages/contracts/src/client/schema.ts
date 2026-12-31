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
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        ExerciseProgress: {
            answers: number;
            correct: boolean;
            firstTryCorrect: boolean | null;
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
            itemId: string;
            /** @enum {string} */
            itemType: "kanji" | "word";
            lessonCard: components["schemas"]["LessonCard"] | null;
            /** @enum {string} */
            reason: "DUE" | "OVERDUE" | "NEW";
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
}
