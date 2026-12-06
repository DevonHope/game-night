# Throwaway Android build environment: JDK 17, Android SDK 35, Gradle 8.11.1.
FROM eclipse-temurin:17-jdk-jammy

ARG CMDLINE_TOOLS=commandlinetools-linux-11076708_latest.zip
ARG GRADLE_VERSION=8.11.1
ENV ANDROID_HOME=/opt/android-sdk
ENV PATH=/opt/gradle/bin:/opt/android-sdk/cmdline-tools/latest/bin:$PATH

RUN apt-get update && apt-get install -y --no-install-recommends unzip curl && rm -rf /var/lib/apt/lists/* \
 && mkdir -p $ANDROID_HOME/cmdline-tools \
 && curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/$CMDLINE_TOOLS \
 && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/tools.zip \
 && yes | sdkmanager --licenses > /dev/null \
 && sdkmanager "platforms;android-35" "build-tools;35.0.0" "build-tools;34.0.0" "platform-tools" > /dev/null \
 && curl -fsSL -o /tmp/gradle.zip https://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip \
 && unzip -q /tmp/gradle.zip -d /opt && mv /opt/gradle-$GRADLE_VERSION /opt/gradle && rm /tmp/gradle.zip \
 && chmod -R a+rX $ANDROID_HOME /opt/gradle
