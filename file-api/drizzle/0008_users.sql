CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"username" text,
	"display_name" text,
	"changed_revision" bigint NOT NULL,
	CONSTRAINT "users_identity_unique" UNIQUE("issuer","subject")
);
