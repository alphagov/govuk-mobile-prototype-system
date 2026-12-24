# Restoring the store

The store is one SQLite file, `system.db`, in `/app/data`. There are two
kinds of copy of it:

- **`nightly.db`**, beside it. The server makes it at 01:17 each night, and
  checks it. Use it if the store is damaged or was changed by mistake.
- **AWS Backup's copies of the whole file system**, one a day, kept for 35
  days. Use one if `nightly.db` is gone, or you need an older day's. Take
  `nightly.db` out of it, never `system.db`: that may have been copied part
  way through a change.

Rehearse first. A rehearsal never touches `system.db`, and the site stays up.

## What has been tried

- **Tried**, on a Mac, with synthetic data: the check, copying `nightly.db`,
  putting it in place of the store, and starting the server on it.
- **Not tried: everything that uses AWS.** That's each `aws` command, ECS
  Exec, the task of its own, and AWS Backup. They're written from AWS's
  documentation. Correct them here when you rehearse.

## Before you start

You need the Session Manager plugin for the AWS CLI, `jq`, and admin access.
Each command below is run in a shell with that access, in London:

```
gds aws once-training-sandbox-admin -- zsh
export AWS_REGION=eu-west-2 NAME=govuk-mobile-prototype-system
```

The copies hold real designers' addresses and prototypes, and what they said
to Claude, in the chat on each Build page. Keep them in `/app/data`:
don't download them.

**A chat a designer has cleared, or deleted with its prototype, is still in
the copies made before that**: in `nightly.db` until the next night, and in
AWS Backup's until each expires, after 35 days. Nothing takes it out sooner.

**Images added to a chat are never in a copy**, only their ids. They're kept for
a day, in a bucket of their own, so a chat that's restored says they've gone.

## Check a copy

You'll need this in each part below. Run it in the task, in `/app`, with the
copy's name at the end. It only reads the copy, and must never be run on
`system.db` while a server is running.

```
node -e '
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync(process.argv[1], { readOnly: true })
console.log(db.prepare("PRAGMA integrity_check").get().integrity_check)
for (const table of ["designers", "prototypes", "versions", "drafts", "invitations", "messages"]) {
  console.log(table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n)
}
console.log("last saved", db.prepare("SELECT MAX(saved_at) AS at FROM versions").get().at)
' data/rehearsal.db
```

It worked if the first line is `ok`, the numbers are about what you expect,
and the last save is from just before the copy was made. If it says anything
else, don't use that copy. One made before chats were kept, in December 2026,
has no `messages`: take that out of the list for it.

## Rehearse with nightly.db

1. Open a shell in the server's running task:

   ```
   TASK=$(aws ecs list-tasks --cluster $NAME --service-name $NAME --query 'taskArns[0]' --output text)
   aws ecs execute-command --cluster $NAME --task $TASK --container app --interactive --command sh
   ```

2. In it, copy the copy, and look at when it was made:

   ```
   cd /app
   ls -l data
   cp data/nightly.db data/rehearsal.db
   ```

3. Check `data/rehearsal.db`, as above.
4. Clear up, and leave: `rm data/rehearsal.db*`, then `exit`.

## Rehearse with AWS Backup

AWS Backup never writes over anything. It puts what it restores in a new
directory at the top of the file system, `aws-backup-restore_` and the time.
The server can't see that, as it's only given the `data` directory, so a task
of its own copies the file across. That task never opens the store.

1. In the AWS console, go to AWS Backup, then the vault for EFS's automatic
   backups, and choose a recovery point of the file system tagged
   `govuk-mobile-prototype-system-data`. Choose Restore, then a partial
   restore, of the one item `/data/nightly.db`, to a directory in the source
   file system, with the default role.

   If it's refused, look at the vault's access policy. AWS says EFS's vault is
   made denying `backup:StartRestoreJob`, and that has to be taken out before
   the first restore. Put it back afterwards.

2. When the restore job is complete, make a task definition that has the whole
   file system at `/restore`, from the server's own:

   ```
   aws ecs describe-task-definition --task-definition $NAME --query taskDefinition --output json | jq '
     { taskRoleArn, executionRoleArn, networkMode, requiresCompatibilities, cpu, memory, runtimePlatform,
       family: "\(.family)-restore",
       volumes: [.volumes[0] | del(.efsVolumeConfiguration.authorizationConfig) | .efsVolumeConfiguration.rootDirectory = "/"],
       containerDefinitions: [.containerDefinitions[0] | del(.secrets, .portMappings)
         | .user = "0" | .command = ["sleep", "3600"] | .mountPoints[0].containerPath = "/restore"] }' > restore-task.json
   aws ecs register-task-definition --cli-input-json file://restore-task.json
   ```

3. Start it, wait for it, and open a shell in it:

   ```
   NETWORK=$(aws ecs describe-services --cluster $NAME --services $NAME --query 'services[0].networkConfiguration' --output json)
   TASK=$(aws ecs run-task --cluster $NAME --task-definition $NAME-restore --launch-type FARGATE \
     --enable-execute-command --network-configuration "$NETWORK" --query 'tasks[0].taskArn' --output text)
   aws ecs wait tasks-running --cluster $NAME --tasks $TASK
   aws ecs execute-command --cluster $NAME --task $TASK --container app --interactive --command sh
   ```

4. In it, copy the file to where the server's task can see it, and leave:

   ```
   ls /restore
   cp /restore/aws-backup-restore_<the time>/data/nightly.db /restore/data/rehearsal.db
   chown 1000:1000 /restore/data/rehearsal.db
   exit
   ```

5. Open a shell in the server's own task, and check `data/rehearsal.db`, as in
   the rehearsal with `nightly.db`. To use it for real, leave it there and go
   to the next part. If not, remove it: `rm data/rehearsal.db*`.
6. Clear up. In the restore task's shell, remove the `aws-backup-restore_`
   directory, by its full name. Then:

   ```
   aws ecs stop-task --cluster $NAME --task $TASK
   aws ecs deregister-task-definition --task-definition $NAME-restore:<its revision>
   ```

## For real

**Everything since the copy was made is lost**, so tell designers first. What
was stopped since then works again: invitations withdrawn, sessions signed
out of, and prototypes deleted. Ask designers to look at their invitations,
and withdraw those again. Chats cleared since then come back too, so ask
designers to clear them again. What Claude used since then is no longer in
its costs, or counted towards the limits on them. Roles, budgets, the monthly
limit, whether images in the chat are on, and who Claude or signing in is off
for are as they were, and so is the record of changes. So look at “Who changed what”, under People, before you start, and note what's
happened since the copy, to do it again.

The site is down from step 1 to step 6. Merge nothing to `main` until it's
done, as a deploy would start the server again.

1. Stop the server, and wait until its task has gone. Only one machine may
   ever have the store open, so don't go on until this says `0`:

   ```
   aws ecs update-service --cluster $NAME --service $NAME --desired-count 0
   aws ecs wait services-stable --cluster $NAME --services $NAME
   aws ecs describe-services --cluster $NAME --services $NAME --query 'services[0].runningCount'
   ```

2. Start one task that only waits, and open a shell in it. This works even if
   the server can't start:

   ```
   NETWORK=$(aws ecs describe-services --cluster $NAME --services $NAME --query 'services[0].networkConfiguration' --output json)
   TASK=$(aws ecs run-task --cluster $NAME --task-definition $NAME --launch-type FARGATE \
     --enable-execute-command --network-configuration "$NETWORK" \
     --overrides '{"containerOverrides":[{"name":"app","command":["sleep","3600"]}]}' \
     --query 'tasks[0].taskArn' --output text)
   aws ecs wait tasks-running --cluster $NAME --tasks $TASK
   aws ecs execute-command --cluster $NAME --task $TASK --container app --interactive --command sh
   ```

3. In it, move the store aside, with the `-wal` and `-shm` files beside it.
   They must go too: SQLite would read them into the restored store. Then put
   the copy in its place. That's `data/nightly.db`, or `data/rehearsal.db` if
   it came from AWS Backup:

   ```
   cd /app
   mkdir data/before-restore
   mv data/system.db* data/before-restore/
   cp data/nightly.db data/system.db
   ls -l data
   ```

4. Check `data/system.db`, as above. No server is running, so that's safe
   here. Then remove the empty files the check leaves, and leave:

   ```
   rm -f data/system.db-wal data/system.db-shm
   exit
   ```

   To go back instead, remove `data/system.db`, and move what's in
   `data/before-restore/` back.

5. Stop the task, and wait until it's gone:

   ```
   aws ecs stop-task --cluster $NAME --task $TASK
   aws ecs wait tasks-stopped --cluster $NAME --tasks $TASK
   ```

6. Start the server:

   ```
   aws ecs update-service --cluster $NAME --service $NAME --desired-count 1
   aws ecs wait services-stable --cluster $NAME --services $NAME
   ```

7. Check it worked: `/health` says `OK`, you can sign in, and your prototypes
   are there and open. The next night, the log says `Made the nightly copy`.
8. Once nobody needs the old store, open a shell in the server's task and
   remove it: `rm -r data/before-restore`. It has real people's addresses in
   it, and what designers said to Claude.
