// ProcessingHelper.ts
import fs from "node:fs"
import path from "node:path"
import { ScreenshotHelper } from "./ScreenshotHelper"
import { IProcessingHelperDeps } from "./main"
import * as axios from "axios"
import { app, BrowserWindow, dialog } from "electron"
import { OpenAI } from "openai"
import { configHelper } from "./ConfigHelper"
import Anthropic from '@anthropic-ai/sdk';

// Interface for Gemini API requests
interface GeminiMessage {
  role: string;
  parts: Array<{
    text?: string;
    inlineData?: {
      mimeType: string;
      data: string;
    }
  }>;
}

interface GeminiResponse {
  candidates: Array<{
    content: {
      parts: Array<{
        text: string;
      }>;
    };
    finishReason: string;
  }>;
}
interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: Array<{
    type: 'text' | 'image';
    text?: string;
    source?: {
      type: 'base64';
      media_type: string;
      data: string;
    };
  }>;
}
export class ProcessingHelper {
  private deps: IProcessingHelperDeps
  private screenshotHelper: ScreenshotHelper
  private openaiClient: OpenAI | null = null
  private geminiApiKey: string | null = null
  private anthropicClient: Anthropic | null = null

  // AbortControllers for API requests
  private currentProcessingAbortController: AbortController | null = null
  private currentExtraProcessingAbortController: AbortController | null = null

  constructor(deps: IProcessingHelperDeps) {
    this.deps = deps
    this.screenshotHelper = deps.getScreenshotHelper()
    
    // Initialize AI client based on config
    this.initializeAIClient();
    
    // Listen for config changes to re-initialize the AI client
    configHelper.on('config-updated', () => {
      this.initializeAIClient();
    });
  }
  
  /**
   * Initialize or reinitialize the AI client with current config
   */
  private initializeAIClient(): void {
    try {
      const config = configHelper.loadConfig();
      
      if (config.apiProvider === "openai") {
        const apiKey = config.apiKeys.openai;
        if (apiKey) {
          this.openaiClient = new OpenAI({ 
            apiKey: apiKey,
            timeout: 60000, // 60 second timeout
            maxRetries: 2   // Retry up to 2 times
          });
          this.geminiApiKey = null;
          this.anthropicClient = null;
          console.log("OpenAI client initialized successfully");
        } else {
          this.openaiClient = null;
          this.geminiApiKey = null;
          this.anthropicClient = null;
          console.warn("No OpenAI API key available, client not initialized");
        }
      } else if (config.apiProvider === "gemini"){
        // Gemini client initialization
        this.openaiClient = null;
        this.anthropicClient = null;
        const apiKey = config.apiKeys.gemini;
        if (apiKey) {
          this.geminiApiKey = apiKey;
          console.log("Gemini API key set successfully");
        } else {
          this.openaiClient = null;
          this.geminiApiKey = null;
          this.anthropicClient = null;
          console.warn("No Gemini API key available, client not initialized");
        }
      } else if (config.apiProvider === "anthropic") {
        // Reset other clients
        this.openaiClient = null;
        this.geminiApiKey = null;
        const apiKey = config.apiKeys.anthropic;
        if (apiKey) {
          this.anthropicClient = new Anthropic({
            apiKey: apiKey,
            timeout: 60000,
            maxRetries: 2
          });
          console.log("Anthropic client initialized successfully");
        } else {
          this.openaiClient = null;
          this.geminiApiKey = null;
          this.anthropicClient = null;
          console.warn("No Anthropic API key available, client not initialized");
        }
      }
    } catch (error) {
      console.error("Failed to initialize AI client:", error);
      this.openaiClient = null;
      this.geminiApiKey = null;
      this.anthropicClient = null;
    }
  }

  private async waitForInitialization(
    mainWindow: BrowserWindow
  ): Promise<void> {
    let attempts = 0
    const maxAttempts = 50 // 5 seconds total

    while (attempts < maxAttempts) {
      const isInitialized = await mainWindow.webContents.executeJavaScript(
        "window.__IS_INITIALIZED__"
      )
      if (isInitialized) return
      await new Promise((resolve) => setTimeout(resolve, 100))
      attempts++
    }
    throw new Error("App failed to initialize after 5 seconds")
  }

  private async getCredits(): Promise<number> {
    const mainWindow = this.deps.getMainWindow()
    if (!mainWindow) return 999 // Unlimited credits in this version

    try {
      await this.waitForInitialization(mainWindow)
      return 999 // Always return sufficient credits to work
    } catch (error) {
      console.error("Error getting credits:", error)
      return 999 // Unlimited credits as fallback
    }
  }

  private async getLanguage(): Promise<string> {
    try {
      // Get language from config
      const config = configHelper.loadConfig();
      if (config.language) {
        return config.language;
      }
      
      // Fallback to window variable if config doesn't have language
      const mainWindow = this.deps.getMainWindow()
      if (mainWindow) {
        try {
          await this.waitForInitialization(mainWindow)
          const language = await mainWindow.webContents.executeJavaScript(
            "window.__LANGUAGE__"
          )

          if (
            typeof language === "string" &&
            language !== undefined &&
            language !== null
          ) {
            return language;
          }
        } catch (err) {
          console.warn("Could not get language from window", err);
        }
      }
      
      // Default fallback
      return "python";
    } catch (error) {
      console.error("Error getting language:", error)
      return "python"
    }
  }

  public async processScreenshots(): Promise<void> {
    console.log("ProcessingHelper.processScreenshots() called")
    const mainWindow = this.deps.getMainWindow()
    if (!mainWindow) {
      console.error("No main window available")
      return
    }

    const config = configHelper.loadConfig();
    console.log("Config loaded:", { apiProvider: config.apiProvider, hasApiKey: !!config.apiKeys[config.apiProvider] });
    
    // First verify we have a valid AI client
    if (config.apiProvider === "openai" && !this.openaiClient) {
      this.initializeAIClient();
      
      if (!this.openaiClient) {
        console.error("OpenAI client not initialized");
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.API_KEY_INVALID
        );
        return;
      }
    } else if (config.apiProvider === "gemini" && !this.geminiApiKey) {
      this.initializeAIClient();
      
      if (!this.geminiApiKey) {
        console.error("Gemini API key not initialized");
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.API_KEY_INVALID
        );
        return;
      }
    } else if (config.apiProvider === "anthropic" && !this.anthropicClient) {
      // Add check for Anthropic client
      this.initializeAIClient();
      
      if (!this.anthropicClient) {
        console.error("Anthropic client not initialized");
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.API_KEY_INVALID
        );
        return;
      }
    }

    const view = this.deps.getView()
    const mode = this.deps.getMode()
    console.log("Processing screenshots in view:", view, "mode:", mode)

    if (view === "queue") {
      mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.INITIAL_START)
      const screenshotQueue = this.screenshotHelper.getScreenshotQueue()
      console.log("Processing main queue screenshots:", screenshotQueue)
      
      // Check if the queue is empty
      if (!screenshotQueue || screenshotQueue.length === 0) {
        console.log("No screenshots found in queue");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        return;
      }

      // Check that files actually exist
      const existingScreenshots = screenshotQueue.filter(path => fs.existsSync(path));
      if (existingScreenshots.length === 0) {
        console.log("Screenshot files don't exist on disk");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        return;
      }

      try {
        // Initialize AbortController
        this.currentProcessingAbortController = new AbortController()
        const { signal } = this.currentProcessingAbortController

        const screenshots = await Promise.all(
          existingScreenshots.map(async (path) => {
            try {
              return {
                path,
                preview: await this.screenshotHelper.getImagePreview(path),
                data: fs.readFileSync(path).toString('base64')
              };
            } catch (err) {
              console.error(`Error reading screenshot ${path}:`, err);
              return null;
            }
          })
        )

        // Filter out any nulls from failed screenshots
        const validScreenshots = screenshots.filter(Boolean);
        
        if (validScreenshots.length === 0) {
          throw new Error("Failed to load screenshot data");
        }

        // Process based on current mode
        console.log("Processing mode:", mode, "- will use", mode === "mcq" ? "MCQ" : "Coding", "processing")
        const result = mode === "mcq" 
          ? await this.processMCQScreenshots(validScreenshots, signal)
          : await this.processCodingScreenshots(validScreenshots, signal)

        if (!result.success) {
          console.log("Processing failed:", result.error)
          if (result.error?.includes("API Key") || result.error?.includes("OpenAI") || result.error?.includes("Gemini")) {
            mainWindow.webContents.send(
              this.deps.PROCESSING_EVENTS.API_KEY_INVALID
            )
          } else {
            mainWindow.webContents.send(
              this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
              result.error
            )
          }
          // Reset view back to queue on error
          console.log("Resetting view to queue due to error")
          this.deps.setView("queue")
          return
        }

        // Only set view to solutions if processing succeeded
        console.log("Setting view to solutions after successful processing")
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.SOLUTION_SUCCESS,
          result.data
        )
        this.deps.setView("solutions")
      } catch (error: any) {
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
          error
        )
        console.error("Processing error:", error)
        if (axios.isCancel(error)) {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
            "Processing was canceled by the user."
          )
        } else {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
            error.message || "Server error. Please try again."
          )
        }
        // Reset view back to queue on error
        console.log("Resetting view to queue due to error")
        this.deps.setView("queue")
      } finally {
        this.currentProcessingAbortController = null
      }
    } else {
      // view == 'solutions'
      const extraScreenshotQueue =
        this.screenshotHelper.getExtraScreenshotQueue()
      console.log("Processing extra queue screenshots:", extraScreenshotQueue)
      
      // Check if the extra queue is empty
      if (!extraScreenshotQueue || extraScreenshotQueue.length === 0) {
        console.log("No extra screenshots found in queue");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        
        return;
      }

      // Check that files actually exist
      const existingExtraScreenshots = extraScreenshotQueue.filter(path => fs.existsSync(path));
      if (existingExtraScreenshots.length === 0) {
        console.log("Extra screenshot files don't exist on disk");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        return;
      }
      
      mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.DEBUG_START)

      // Initialize AbortController
      this.currentExtraProcessingAbortController = new AbortController()
      const { signal } = this.currentExtraProcessingAbortController

      try {
        // Get all screenshots (both main and extra) for processing
        const allPaths = [
          ...this.screenshotHelper.getScreenshotQueue(),
          ...existingExtraScreenshots
        ];
        
        const screenshots = await Promise.all(
          allPaths.map(async (path) => {
            try {
              if (!fs.existsSync(path)) {
                console.warn(`Screenshot file does not exist: ${path}`);
                return null;
              }
              
              return {
                path,
                preview: await this.screenshotHelper.getImagePreview(path),
                data: fs.readFileSync(path).toString('base64')
              };
            } catch (err) {
              console.error(`Error reading screenshot ${path}:`, err);
              return null;
            }
          })
        )
        
        // Filter out any nulls from failed screenshots
        const validScreenshots = screenshots.filter(Boolean);
        
        if (validScreenshots.length === 0) {
          throw new Error("Failed to load screenshot data for debugging");
        }
        
        console.log(
          "Combined screenshots for processing:",
          validScreenshots.map((s) => s.path)
        )

        const result = await this.processExtraScreenshotsHelper(
          validScreenshots,
          signal
        )

        if (result.success) {
          this.deps.setHasDebugged(true)
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.DEBUG_SUCCESS,
            result.data
          )
        } else {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.DEBUG_ERROR,
            result.error
          )
        }
      } catch (error: any) {
        if (axios.isCancel(error)) {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.DEBUG_ERROR,
            "Extra processing was canceled by the user."
          )
        } else {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.DEBUG_ERROR,
            error.message
          )
        }
      } finally {
        this.currentExtraProcessingAbortController = null
      }
    }
  }

  /**
   * Process screenshots with a specific model (for manual model selection)
   */
  public async processScreenshotsWithModel(model: string, provider: "openai" | "anthropic" | "gemini"): Promise<void> {
    console.log(`ProcessingHelper.processScreenshotsWithModel() called with model: ${model}, provider: ${provider}`);
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow) {
      console.error("No main window available");
      return;
    }

    const config = configHelper.loadConfig();
    const apiKey = configHelper.getApiKey(provider);
    
    if (!apiKey || apiKey.trim().length === 0) {
      console.error(`No API key configured for ${provider}`);
      mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.API_KEY_INVALID);
      return;
    }

    const view = this.deps.getView();
    const mode = this.deps.getMode();
    console.log("Processing screenshots in view:", view, "mode:", mode, "with model:", model);

    if (view === "queue") {
      mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.INITIAL_START);
      const screenshotQueue = this.screenshotHelper.getScreenshotQueue();
      console.log("Processing main queue screenshots:", screenshotQueue);
      
      // Check if the queue is empty
      if (!screenshotQueue || screenshotQueue.length === 0) {
        console.log("No screenshots found in queue");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        return;
      }

      // Check that files actually exist
      const existingScreenshots = screenshotQueue.filter(path => fs.existsSync(path));
      if (existingScreenshots.length === 0) {
        console.log("Screenshot files don't exist on disk");
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS);
        return;
      }

      try {
        // Initialize AbortController
        this.currentProcessingAbortController = new AbortController();
        const { signal } = this.currentProcessingAbortController;

        const screenshots = await Promise.all(
          existingScreenshots.map(async (path) => {
            try {
              return {
                path,
                preview: await this.screenshotHelper.getImagePreview(path),
                data: fs.readFileSync(path).toString('base64')
              };
            } catch (err) {
              console.error(`Error reading screenshot ${path}:`, err);
              return null;
            }
          })
        );

        // Filter out any nulls from failed screenshots
        const validScreenshots = screenshots.filter(Boolean);
        
        if (validScreenshots.length === 0) {
          throw new Error("Failed to load screenshot data");
        }

        // Process based on current mode with specific model
        console.log("Processing mode:", mode, "- will use", mode === "mcq" ? "MCQ" : "Coding", "processing with model:", model);
        const result = mode === "mcq" 
          ? await this.processMCQScreenshotsWithModel(validScreenshots, signal, model, provider, apiKey)
          : await this.processCodingScreenshotsWithModel(validScreenshots, signal, model, provider, apiKey);

        if (!result.success) {
          console.log("Processing failed:", result.error);
          if (result.error?.includes("API Key") || result.error?.includes("OpenAI") || result.error?.includes("Gemini") || result.error?.includes("Anthropic")) {
            mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.API_KEY_INVALID);
          } else {
            mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, result.error);
          }
          // Reset view back to queue on error
          console.log("Resetting view to queue due to error");
          this.deps.setView("queue");
          return;
        }

        // Only set view to solutions if processing succeeded
        console.log("Setting view to solutions after successful processing");
        console.log("DEBUG: Solution data being sent to UI:", JSON.stringify(result.data, null, 2));
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.SOLUTION_SUCCESS, result.data);
        this.deps.setView("solutions");
      } catch (error: any) {
        mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, error);
        console.error("Processing error:", error);
        if (axios.isCancel(error)) {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
            "Processing was canceled by the user."
          );
        } else {
          mainWindow.webContents.send(
            this.deps.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
            error.message || "An unknown error occurred during processing."
          );
        }
        // Reset view back to queue on error
        console.log("Resetting view to queue due to error");
        this.deps.setView("queue");
      } finally {
        this.currentProcessingAbortController = null;
      }
    }
  }

  /**
   * Process MCQ screenshots with a specific model
   */
  private async processMCQScreenshotsWithModel(
    screenshots: Array<{ path: string; data: string }>,
    signal: AbortSignal,
    model: string,
    provider: "openai" | "anthropic" | "gemini",
    apiKey: string
  ) {
    try {
      const language = await this.getLanguage();
      const mainWindow = this.deps.getMainWindow();
      
      // Step 1: Analyze MCQ question using AI Vision API
      console.log(`Analyzing MCQ question with ${provider} ${model}...`);
      
      const analysisResult = await this.analyzeWithSpecificModel(
        screenshots,
        "mcq",
        model,
        provider,
        apiKey,
        signal
      );
      
      console.log("DEBUG: Raw MCQ analysis result:", JSON.stringify(analysisResult, null, 2));
      
      if (!analysisResult.success) {
        return analysisResult;
      }
      
      // Send PROBLEM_EXTRACTED event to update UI
      if (mainWindow) {
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.PROBLEM_EXTRACTED,
          {
            problem_statement: analysisResult.data.question,
            constraints: "MCQ Question",
            example_input: "Multiple Choice Options",
            example_output: `Correct Answer: ${analysisResult.data.answer}`
          }
        );
      }
      
      // Format the response to match what the UI expects (same structure as original MCQ processing)
      const mcqData = analysisResult.data;
      
      // Handle raw response from Claude Sonnet 4
      if (mcqData.rawResponse) {
        const formattedResponse = {
          code: mcqData.explanation, // Raw response with line breaks
          debug_analysis: "Raw Claude Sonnet 4 Response",
          thoughts: ["Raw response from Claude Sonnet 4"],
          time_complexity: null as string | null,
          space_complexity: null as string | null
        };
        
        return {
          success: true,
          data: formattedResponse
        };
      }
      
      let codeContent = "";
      let thoughtsContent: string[] = [];
      
      if (mcqData.allQuestions && mcqData.allQuestions.length > 1) {
        // Multiple questions formatting (removed ** markdown)
        codeContent = `MCQ Analysis - ${mcqData.allQuestions.length} Questions\n\n`;
        
        mcqData.allQuestions.forEach((q: any, idx: number) => {
          codeContent += `Question ${idx + 1}\n${this.stripMarkdown(q.question)}\n\n`;
          codeContent += `Options:\n${q.options?.map((opt: any, optIdx: number) => `${String.fromCharCode(65 + optIdx)}. ${this.stripMarkdown(opt)}`).join('\n') || 'No options found'}\n\n`;
          codeContent += `Correct Answer: ${q.answer}\n\n`;
          codeContent += `Explanation: ${this.stripMarkdown(q.explanation)}\n\n---\n\n`;
        });
        
        // Thoughts section with all answers - ensure all questions are included
        thoughtsContent = [
          `Analyzed ${mcqData.allQuestions.length} MCQ questions`
        ];
        
        // Add each question's answer to thoughts
        mcqData.allQuestions.forEach((q: any, idx: number) => {
          // Find the answer option text based on the answer letter
          const answerIndex = q.answer.charCodeAt(0) - 65; // A=0, B=1, C=2, D=3
          const answerOptionText = q.options && q.options[answerIndex] 
            ? this.stripMarkdown(q.options[answerIndex])
            : `Option ${q.answer}`;
          
          thoughtsContent.push(`Q${idx + 1}: Answer ${q.answer} - ${answerOptionText}`);
        });
        
      } else {
        // Single question formatting (removed ** markdown)
        codeContent = `MCQ Analysis\n\nQuestion: ${this.stripMarkdown(mcqData.question)}\n\nOptions:\n${mcqData.options?.map((opt: any, idx: number) => `${String.fromCharCode(65 + idx)}. ${this.stripMarkdown(opt)}`).join('\n') || 'No options found'}\n\nCorrect Answer: ${mcqData.answer}\n\nExplanation: ${this.stripMarkdown(mcqData.explanation)}`;
        
        thoughtsContent = [
          "Analyzed MCQ question",
          `Correct answer: ${mcqData.answer}`
        ];
      }
      
      const formattedResponse = {
        code: codeContent,
        debug_analysis: `MCQ Analysis\n\n${mcqData.explanation}`,
        thoughts: thoughtsContent,
        time_complexity: null as string | null,
        space_complexity: null as string | null
      };
      
      console.log("DEBUG: Thoughts content:", thoughtsContent);
      console.log("DEBUG: Number of thoughts:", thoughtsContent.length);
      console.log("DEBUG: Formatted MCQ response:", JSON.stringify(formattedResponse, null, 2));
      
      return {
        success: true,
        data: formattedResponse
      };
    } catch (error: any) {
      console.error("Error in processMCQScreenshotsWithModel:", error);
      return {
        success: false,
        error: error.message || "Failed to process MCQ screenshots"
      };
    }
  }

  /**
   * Process coding screenshots with a specific model
   */
  private async processCodingScreenshotsWithModel(
    screenshots: Array<{ path: string; data: string }>,
    signal: AbortSignal,
    model: string,
    provider: "openai" | "anthropic" | "gemini",
    apiKey: string
  ) {
    try {
      const language = await this.getLanguage();
      const mainWindow = this.deps.getMainWindow();
      
      // Step 1: Extract coding problem
      console.log(`Extracting coding problem with ${provider} ${model}...`);
      
      const extractionResult = await this.analyzeWithSpecificModel(
        screenshots,
        "extraction",
        model,
        provider,
        apiKey,
        signal
      );
      
      if (!extractionResult.success) {
        return extractionResult;
      }
      
      // Send PROBLEM_EXTRACTED event to update UI
      if (mainWindow) {
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.PROBLEM_EXTRACTED,
          {
            problem_statement: extractionResult.data.problem,
            constraints: "See problem statement",
            example_input: "See problem statement",
            example_output: "See problem statement"
          }
        );
      }
      
      // Step 2: Generate solution
      console.log(`Generating solution with ${provider} ${model}...`);
      
      const solutionResult = await this.generateSolutionWithSpecificModel(
        extractionResult.data.problem,
        language,
        model,
        provider,
        apiKey,
        signal
      );
      
      if (!solutionResult.success) {
        return solutionResult;
      }
      
      return {
        success: true,
        data: {
          type: "coding",
          problem: extractionResult.data.problem,
          solution: solutionResult.data.solution,
          model: model,
          provider: provider
        }
      };
    } catch (error: any) {
      console.error("Error in processCodingScreenshotsWithModel:", error);
      return {
        success: false,
        error: error.message || "Failed to process coding screenshots"
      };
    }
  }

  private async processMCQScreenshots(
    screenshots: Array<{ path: string; data: string }>,
    signal: AbortSignal
  ) {
    try {
      const config = configHelper.loadConfig();
      const language = await this.getLanguage();
      const mainWindow = this.deps.getMainWindow();
      
      // Step 1: Analyze MCQ question using AI Vision API
      const imageDataList = screenshots.map(screenshot => screenshot.data);
      
      // Update the user on progress
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Analyzing MCQ question from screenshots...",
          progress: 20
        });
      }

      let mcqAnalysis;
      
      if (config.apiProvider === "openai") {
        // Verify OpenAI client
        if (!this.openaiClient) {
          this.initializeAIClient(); // Try to reinitialize
          
          if (!this.openaiClient) {
            return {
              success: false,
              error: "OpenAI API key not configured or invalid. Please check your settings."
            };
          }
        }

        // Use OpenAI for MCQ analysis
        const messages = [
          {
            role: "system" as const, 
            content: "Analyze the screenshot and identify all multiple choice questions present. For each question, provide the correct answer and explanation. Return the information in JSON format with this structure: { \"questions\": [ { \"question_number\": 1, \"question_text\": \"...\", \"options\": [{\"letter\": \"A\", \"text\": \"...\"}, ...], \"correct_answer\": \"A\", \"explanation\": \"...\" }, ... ] }. If there's only one question, still use the array format. Just return the structured JSON without any other text"
          },
          {
            role: "user" as const,
            content: [
              {
                type: "text" as const, 
                text: "Analyze this MCQ question from the screenshots. Identify the question, all options, determine the correct answer, and provide a detailed explanation. Return in JSON format."
              },
              ...imageDataList.map(data => ({
                type: "image_url" as const,
                image_url: { url: `data:image/png;base64,${data}` }
              }))
            ]
          }
        ];

        // Send to OpenAI Vision API
        const extractionResponse = await this.openaiClient.chat.completions.create({
          model: "gpt-4.1",
          messages: messages,
          max_tokens: 4000,
          temperature: 0.2
        });
        
        // Log token usage
        console.log('Token Usage - MCQ Analysis:');
        console.log(`  Input tokens: ${extractionResponse.usage.prompt_tokens}`);
        console.log(`  Output tokens: ${extractionResponse.usage.completion_tokens}`);
        console.log(`  Total tokens: ${extractionResponse.usage.total_tokens}`);

        // Parse the response
        try {
          const responseText = extractionResponse.choices[0].message.content;
          // Handle when OpenAI might wrap the JSON in markdown code blocks
          const jsonText = responseText.replace(/```json|```/g, '').trim();
          mcqAnalysis = JSON.parse(jsonText);
        } catch (error) {
          console.error("Error parsing OpenAI response:", error);
          return {
            success: false,
            error: "Failed to parse MCQ analysis. Please try again or use clearer screenshots."
          };
        }
      } else if (config.apiProvider === "gemini")  {
        // Use Gemini API
        if (!this.geminiApiKey) {
          return {
            success: false,
            error: "Gemini API key not configured. Please check your settings."
          };
        }

        try {
          // Create Gemini message structure
          const geminiMessages: GeminiMessage[] = [
            {
              role: "user",
              parts: [
                {
                  text: "You are an expert MCQ analyzer which can also analyze MCQ option given in fractions. Analyze the screenshot and identify ALL multiple choice questions present. For each question, provide the correct answer and explanation. Return the information in JSON format with this structure: { \"questions\": [ { \"question_number\": 1, \"question_text\": \"...\", \"options\": [{\"letter\": \"A\", \"text\": \"...\"}, ...], \"correct_answer\": \"A\", \"explanation\": \"...\" }, ... ] }. If there's only one question, still use the array format. Just return the structured JSON without any other text"
                },
                ...imageDataList.map(data => ({
                  inlineData: {
                    mimeType: "image/png",
                    data: data
                  }
                }))
              ]
            }
          ];

          // Make API request to Gemini
          const response = await axios.default.post(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${this.geminiApiKey}`,
            {
              contents: geminiMessages,
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 4000
              }
            },
            { signal }
          );

          const responseData = response.data as GeminiResponse;
          
          if (!responseData.candidates || responseData.candidates.length === 0) {
            throw new Error("Empty response from Gemini API");
          }
          
          const responseText = responseData.candidates[0].content.parts[0].text;
          
          // Handle when Gemini might wrap the JSON in markdown code blocks
          const jsonText = responseText.replace(/```json|```/g, '').trim();
          mcqAnalysis = JSON.parse(jsonText);
        } catch (error) {
          console.error("Error using Gemini API:", error);
          return {
            success: false,
            error: "Failed to process with Gemini API. Please check your API key or try again later."
          };
        }
      } else if (config.apiProvider === "anthropic") {
        if (!this.anthropicClient) {
          return {
            success: false,
            error: "Anthropic API key not configured. Please check your settings."
          };
        }

        try {
          const messages = [
            {
              role: "user" as const,
              content: [
                {
                  type: "text" as const,
                  text: "You are an expert MCQ analyzer which can also analyze MCQ option given in fractions. Analyze the screenshot and identify ALL multiple choice questions present. For each question, provide the correct answer and explanation. Return the information in JSON format with this structure: { \"questions\": [ { \"question_number\": 1, \"question_text\": \"...\", \"options\": [{\"letter\": \"A\", \"text\": \"...\"}, ...], \"correct_answer\": \"A\", \"explanation\": \"...\" }, ... ] }. If there's only one question, still use the array format. Just return the structured JSON without any other text"
                },
                ...imageDataList.map(data => ({
                  type: "image" as const,
                  source: {
                    type: "base64" as const,
                    media_type: "image/png" as const,
                    data: data
                  }
                }))
              ]
            }
          ];

          const response = await this.anthropicClient.messages.create({
            model: "claude-sonnet-4-20250514",
            max_tokens: 4000,
            messages: messages,
            temperature: 0.2
          });

          const responseText = (response.content[0] as { type: 'text', text: string }).text;
          const jsonText = responseText.replace(/```json|```/g, '').trim();
          mcqAnalysis = JSON.parse(jsonText);
        } catch (error: any) {
          console.error("Error using Anthropic API:", error);

          // Add specific handling for Claude's limitations
          if (error.status === 429) {
            return {
              success: false,
              error: "Claude API rate limit exceeded. Please wait a few minutes before trying again."
            };
          } else if (error.status === 413 || (error.message && error.message.includes("token"))) {
            return {
              success: false,
              error: "Your screenshots contain too much information for Claude to process. Switch to OpenAI or Gemini in settings which can handle larger inputs."
            };
          }

          return {
            success: false,
            error: "Failed to process with Anthropic API. Please check your API key or try again later."
          };
        }
      }
      
      // Update the user on progress
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "MCQ analysis complete. Preparing response...",
          progress: 80
        });
      }

      // Format the MCQ analysis into the expected response format
      // Handle both single question (legacy) and multiple questions (new format)
      let questions = [];
      if (mcqAnalysis.questions && Array.isArray(mcqAnalysis.questions)) {
        // New format with multiple questions
        questions = mcqAnalysis.questions;
      } else if (mcqAnalysis.question_text) {
        // Legacy format with single question - convert to array format
        questions = [{
          question_number: 1,
          question_text: mcqAnalysis.question_text,
          options: mcqAnalysis.options,
          correct_answer: mcqAnalysis.correct_answer,
          explanation: mcqAnalysis.explanation
        }];
      }

      // Format all questions for display
      const formattedQuestions = questions.map((q: any, index: number) => {
        const explanation = q.explanation || 'Explanation not provided by AI analysis.';
        return {
          number: q.question_number || (index + 1),
          text: q.question_text,
          options: q.options,
          correct_answer: q.correct_answer,
          explanation: explanation
        };
      });

      // Create formatted response
      const codeContent = formattedQuestions.map((q: any) => 
        `Question ${q.number}: ${q.text}\n\nOptions:\n${q.options.map((opt: any) => `${opt.letter}. ${opt.text}`).join('\n')}\n\nCorrect Answer: ${q.correct_answer}\n\nExplanation:\n${q.explanation}`
      ).join('\n\n' + '='.repeat(50) + '\n\n');

      const debugContent = formattedQuestions.map((q: any) => 
        `## Question ${q.number}\n${q.text}\n\n### Options\n${q.options.map((opt: any) => `${opt.letter}. ${opt.text}`).join('\n\n')}\n\n### Correct Answer: ${q.correct_answer}\n\n### Explanation\n${q.explanation}`
      ).join('\n\n' + '-'.repeat(30) + '\n\n');

      const allCorrectAnswers = formattedQuestions.map((q: any) => `Q${q.number}: ${q.correct_answer}`).join(', ');

      const formattedResponse = {
        code: codeContent,
        debug_analysis: `# MCQ Analysis (${formattedQuestions.length} Question${formattedQuestions.length > 1 ? 's' : ''})\n\n${debugContent}`,
        thoughts: [
          `Analyzed ${formattedQuestions.length} question${formattedQuestions.length > 1 ? 's' : ''}`,
          `Correct answers: ${allCorrectAnswers}`
        ],
        // Remove complexity for MCQ mode
        time_complexity: null as string | null,
        space_complexity: null as string | null
      };

      // Store MCQ info in AppState (reusing problem info structure)
      const problemStatement = formattedQuestions.length > 1 
        ? `Multiple Choice Questions (${formattedQuestions.length} questions)`
        : formattedQuestions[0]?.text || 'MCQ Question';
      
      this.deps.setProblemInfo({
        problem_statement: problemStatement,
        constraints: "MCQ Question",
        example_input: "Multiple Choice Options",
        example_output: `Correct Answer${formattedQuestions.length > 1 ? 's' : ''}: ${allCorrectAnswers}`
      });

      // Send success events
      if (mainWindow) {
        // Clear any existing extra screenshots
        this.screenshotHelper.clearExtraScreenshotQueue();
        
        // Final progress update
        mainWindow.webContents.send("processing-status", {
          message: "MCQ analysis completed successfully",
          progress: 100
        });
        
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.PROBLEM_EXTRACTED,
          {
            problem_statement: mcqAnalysis.question_text,
            constraints: "MCQ Question",
            example_input: "Multiple Choice Options",
            example_output: `Correct Answer: ${mcqAnalysis.correct_answer}`
          }
        );
        
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.SOLUTION_SUCCESS,
          formattedResponse
        );
        
        return { success: true, data: formattedResponse };
      }

      return { success: false, error: "Failed to process MCQ screenshots" };
    } catch (error: any) {
      // If the request was cancelled, don't retry
      if (axios.isCancel(error)) {
        return {
          success: false,
          error: "Processing was canceled by the user."
        };
      }
      
      // Handle OpenAI API errors specifically
      if (error?.response?.status === 401) {
        return {
          success: false,
          error: "Invalid OpenAI API key. Please check your settings."
        };
      } else if (error?.response?.status === 429) {
        return {
          success: false,
          error: "OpenAI API rate limit exceeded or insufficient credits. Please try again later."
        };
      } else if (error?.response?.status === 500) {
        return {
          success: false,
          error: "OpenAI server error. Please try again later."
        };
      }

      console.error("API Error Details:", error);
      return { 
        success: false, 
        error: error.message || "Failed to process screenshots. Please try again." 
      };
    }
  }

  private async processCodingScreenshots(
    screenshots: Array<{ path: string; data: string }>,
    signal: AbortSignal
  ) {
    console.log("processCodingScreenshots() called with", screenshots.length, "screenshots")
    try {
      const config = configHelper.loadConfig();
      const language = await this.getLanguage();
      const mainWindow = this.deps.getMainWindow();
      console.log("Coding mode config:", { apiProvider: config.apiProvider, hasApiKey: !!config.apiKeys[config.apiProvider], language });
      
      // Step 1: Extract problem statement from screenshots using AI Vision API
      const imageDataList = screenshots.map(screenshot => screenshot.data);
      
      // Update the user on progress
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Extracting problem statement from screenshots...",
          progress: 20
        });
      }

      let problemInfo: any;

      if (config.apiProvider === "openai") {
        if (!this.openaiClient) {
          return {
            success: false,
            error: "OpenAI API key not configured. Please check your settings."
          };
        }

        const messages = [
          {
            role: "user" as const,
            content: [
              {
                type: "text" as const,
                text: `You are an expert coding question solver. Analyze the provided screenshots and extract the coding problem details.

Please provide a JSON response with the following structure:
{
  "problem_statement": "Clear description of the problem",
  "constraints": "List of constraints and requirements",
  "example_input": "Example input format",
  "example_output": "Expected output format",
  "difficulty": "Easy/Medium/Hard",
  "topics": ["relevant topics like arrays, strings, etc."]
}

Focus on extracting the core problem requirements, constraints, and examples clearly.`
              },
              ...imageDataList.map(data => ({
                type: "image_url" as const,
                image_url: {
                  url: `data:image/png;base64,${data}`
                }
              }))
            ]
          }
        ];

        if (mainWindow) {
          mainWindow.webContents.send("processing-status", {
            message: "Analyzing problem with OpenAI...",
            progress: 40
          });
        }

        const response = await this.openaiClient.chat.completions.create({
          model: "gpt-4.1",
          messages: messages,
          max_tokens: 4000,
          temperature: 0.2
        }, { signal });
        
        // Log token usage
        console.log('Token Usage - Coding Problem Extraction:');
        console.log(`  Input tokens: ${response.usage.prompt_tokens}`);
        console.log(`  Output tokens: ${response.usage.completion_tokens}`);
        console.log(`  Total tokens: ${response.usage.total_tokens}`);

        const responseText = response.choices[0]?.message?.content;
        if (!responseText) {
          throw new Error("Empty response from OpenAI API");
        }

        // Handle when OpenAI might wrap the JSON in markdown code blocks
        const jsonText = responseText.replace(/```json|```/g, '').trim();
        problemInfo = JSON.parse(jsonText);
      } else if (config.apiProvider === "gemini") {
        if (!this.geminiApiKey) {
          return {
            success: false,
            error: "Gemini API key not configured. Please check your settings."
          };
        }

        const geminiMessages = [
          {
            role: "user",
            parts: [
              {
                text: `You are an expert coding question solver. Analyze the provided screenshots and extract the coding problem details.

Please provide a JSON response with the following structure:
{
  "problem_statement": "Clear description of the problem",
  "constraints": "List of constraints and requirements",
  "example_input": "Example input format",
  "example_output": "Expected output format",
  "difficulty": "Easy/Medium/Hard",
  "topics": ["relevant topics like arrays, strings, etc."]
}

Focus on extracting the core problem requirements, constraints, and examples clearly.`
              },
              ...imageDataList.map(data => ({
                inlineData: {
                  mimeType: "image/png",
                  data: data
                }
              }))
            ]
          }
        ];

        if (mainWindow) {
          mainWindow.webContents.send("processing-status", {
            message: "Analyzing problem with Gemini...",
            progress: 40
          });
        }

        const response = await axios.default.post(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${this.geminiApiKey}`,
          {
            contents: geminiMessages,
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 4000
            }
          },
          { signal }
        );

        const responseData = response.data as GeminiResponse;
        
        if (!responseData.candidates || responseData.candidates.length === 0) {
          throw new Error("Empty response from Gemini API");
        }
        
        const responseText = responseData.candidates[0].content.parts[0].text;
        
        // Handle when Gemini might wrap the JSON in markdown code blocks
        const jsonText = responseText.replace(/```json|```/g, '').trim();
        problemInfo = JSON.parse(jsonText);
      } else if (config.apiProvider === "anthropic") {
        if (!this.anthropicClient) {
          return {
            success: false,
            error: "Anthropic API key not configured. Please check your settings."
          };
        }
        
        try {
          const messages = [
            {
              role: "user" as const,
              content: [
                {
                  type: "text" as const,
                  text: `You are an expert coding question solver. Analyze the provided screenshots and extract the coding problem details.

Please provide a JSON response with the following structure:
{
  "problem_statement": "Clear description of the problem",
  "constraints": "List of constraints and requirements",
  "example_input": "Example input format",
  "example_output": "Expected output format",
  "difficulty": "Easy/Medium/Hard",
  "topics": ["relevant topics like arrays, strings, etc."]
}

Focus on extracting the core problem requirements, constraints, and examples clearly.`
                },
                ...imageDataList.map(data => ({
                  type: "image" as const,
                  source: {
                    type: "base64" as const,
                    media_type: "image/png" as const,
                    data: data
                  }
                }))
              ]
            }
          ];

          const response = await this.anthropicClient.messages.create({
            model: "claude-sonnet-4-20250514",
            max_tokens: 4000,
            messages: messages,
            temperature: 0.2
          });

          const responseText = (response.content[0] as { type: 'text', text: string }).text;
          const jsonText = responseText.replace(/```json|```/g, '').trim();
          problemInfo = JSON.parse(jsonText);
        } catch (error: any) {
          console.error("Error using Anthropic API:", error);
          return {
            success: false,
            error: "Failed to process with Anthropic API. Please check your API key or try again later."
          };
        }
      }
      
      // Update the user on progress
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Problem extracted. Generating solution...",
          progress: 60
        });
      }

      // Store problem info
      this.deps.setProblemInfo(problemInfo);

      // Step 2: Generate solution
      const solutionResult = await this.generateSolutionsHelper(signal);
      
      if (!solutionResult.success) {
        return solutionResult;
      }

      // Send success events
      if (mainWindow) {
        // Clear any existing extra screenshots
        this.screenshotHelper.clearExtraScreenshotQueue();
        
        // Final progress update
        mainWindow.webContents.send("processing-status", {
          message: "Coding solution generated successfully",
          progress: 100
        });
        
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.PROBLEM_EXTRACTED,
          problemInfo
        );
        
        mainWindow.webContents.send(
          this.deps.PROCESSING_EVENTS.SOLUTION_SUCCESS,
          solutionResult.data
        );
        
        return { success: true, data: solutionResult.data };
      }

      return { success: false, error: "Failed to process coding screenshots" };
    } catch (error: any) {
      // If the request was cancelled, don't retry
      if (axios.isCancel(error)) {
        return {
          success: false,
          error: "Processing was canceled by the user."
        };
      }
      
      // Handle API errors
      if (error?.response?.status === 401) {
        return {
          success: false,
          error: "Invalid API key. Please check your settings."
        };
      } else if (error?.response?.status === 429) {
        return {
          success: false,
          error: "API rate limit exceeded. Please try again later."
        };
      } else if (error?.response?.status === 500) {
        return {
          success: false,
          error: "API server error. Please try again later."
        };
      }

      console.error("API Error Details:", error);
      return { 
        success: false, 
        error: error.message || "Failed to process coding screenshots. Please try again." 
      };
    }
  }

  private async generateSolutionsHelper(signal: AbortSignal) {
    try {
      const problemInfo = this.deps.getProblemInfo();
      const language = await this.getLanguage();
      const config = configHelper.loadConfig();
      const mainWindow = this.deps.getMainWindow();

      if (!problemInfo) {
        throw new Error("No problem info available");
      }

      // Update progress status
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Creating optimal solution with detailed explanations...",
          progress: 60
        });
      }

      // Create prompt for solution generation
      const promptText = `
Generate a detailed solution for the following coding problem:

PROBLEM STATEMENT:
${problemInfo.problem_statement}

CONSTRAINTS:
${problemInfo.constraints || "No specific constraints provided."}

EXAMPLE INPUT:
${problemInfo.example_input || "No example input provided."}

EXAMPLE OUTPUT:
${problemInfo.example_output || "No example output provided."}

LANGUAGE: ${language}

I need the response in the following format:
1. Code: A clean, optimized implementation in ${language}
2. Your Thoughts: A list of key insights and reasoning behind your approach
3. Time complexity: O(X) with a detailed explanation (at least 2 sentences)
4. Space complexity: O(X) with a detailed explanation (at least 2 sentences)

For complexity explanations, please be thorough. For example: "Time complexity: O(n) because we iterate through the array only once. This is optimal as we need to examine each element at least once to find the solution." or "Space complexity: O(n) because in the worst case, we store all elements in the hashmap. The additional space scales linearly with the input size."

Your solution should be efficient, well-commented, and handle edge cases.
`;

      let responseContent;
      
      if (config.apiProvider === "openai") {
        // OpenAI processing
        if (!this.openaiClient) {
          return {
            success: false,
            error: "OpenAI API key not configured. Please check your settings."
          };
        }
        
        // Send to OpenAI API
        const solutionResponse = await this.openaiClient.chat.completions.create({
          model: "gpt-4.1",
          messages: [
            { role: "system", content: "You are an expert coding question solver. Provide clear, optimal solutions with detailed explanations." },
            { role: "user", content: promptText }
          ],
          max_tokens: 4000,
          temperature: 0.2
        });
        
        // Log token usage
        console.log('Token Usage - Solution Generation:');
        console.log(`  Input tokens: ${solutionResponse.usage.prompt_tokens}`);
        console.log(`  Output tokens: ${solutionResponse.usage.completion_tokens}`);
        console.log(`  Total tokens: ${solutionResponse.usage.total_tokens}`);

        responseContent = solutionResponse.choices[0].message.content;
      } else if (config.apiProvider === "gemini")  {
        // Gemini processing
        if (!this.geminiApiKey) {
          return {
            success: false,
            error: "Gemini API key not configured. Please check your settings."
          };
        }
        
        try {
          // Create Gemini message structure
          const geminiMessages = [
            {
              role: "user",
              parts: [
                {
                  text: `You are an expert coding question solver. Provide a clear, optimal solution with detailed explanations for this problem:\n\n${promptText}`
                }
              ]
            }
          ];

          // Make API request to Gemini
          const response = await axios.default.post(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${this.geminiApiKey}`,
            {
              contents: geminiMessages,
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 4000
              }
            },
            { signal }
          );

          const responseData = response.data as GeminiResponse;
          
          if (!responseData.candidates || responseData.candidates.length === 0) {
            throw new Error("Empty response from Gemini API");
          }
          
          responseContent = responseData.candidates[0].content.parts[0].text;
        } catch (error) {
          console.error("Error using Gemini API for solution:", error);
          return {
            success: false,
            error: "Failed to generate solution with Gemini API. Please check your API key or try again later."
          };
        }
      } else if (config.apiProvider === "anthropic") {
        // Anthropic processing
        if (!this.anthropicClient) {
          return {
            success: false,
            error: "Anthropic API key not configured. Please check your settings."
          };
        }
        
        try {
          const messages = [
            {
              role: "user" as const,
              content: [
                {
                  type: "text" as const,
                  text: `You are an expert coding question solver. Provide a clear, optimal solution with detailed explanations for this problem:\n\n${promptText}`
                }
              ]
            }
          ];

          // Send to Anthropic API
          const response = await this.anthropicClient.messages.create({
            model: "claude-sonnet-4-20250514",
            max_tokens: 4000,
            messages: messages,
            temperature: 0.2
          });

          responseContent = (response.content[0] as { type: 'text', text: string }).text;
        } catch (error: any) {
          console.error("Error using Anthropic API for solution:", error);

          // Add specific handling for Claude's limitations
          if (error.status === 429) {
            return {
              success: false,
              error: "Claude API rate limit exceeded. Please wait a few minutes before trying again."
            };
          } else if (error.status === 413 || (error.message && error.message.includes("token"))) {
            return {
              success: false,
              error: "Your screenshots contain too much information for Claude to process. Switch to OpenAI or Gemini in settings which can handle larger inputs."
            };
          }

          return {
            success: false,
            error: "Failed to generate solution with Anthropic API. Please check your API key or try again later."
          };
        }
      }
      
      // Extract parts from the response
      const codeMatch = responseContent.match(/```(?:\w+)?\s*([\s\S]*?)```/);
      const code = codeMatch ? codeMatch[1].trim() : responseContent;
      
      // Extract thoughts, looking for bullet points or numbered lists
      const thoughtsRegex = /(?:Thoughts:|Key Insights:|Reasoning:|Approach:)([\s\S]*?)(?:Time complexity:|$)/i;
      const thoughtsMatch = responseContent.match(thoughtsRegex);
      let thoughts: string[] = [];
      
      console.log("Raw AI response for debugging:", responseContent.substring(0, 500) + "...");
      if (thoughtsMatch) {
        console.log("Thoughts section found:", thoughtsMatch[1]);
      }
      
      if (thoughtsMatch && thoughtsMatch[1]) {
        // Extract bullet points or numbered items
        const bulletPoints = thoughtsMatch[1].match(/(?:^|\n)\s*(?:[-*•]|\d+\.|\*\d+\.)\s*(.*)/g);
        if (bulletPoints) {
          thoughts = bulletPoints.map(point => 
            point.replace(/^\s*(?:[-*•]|\d+\.|\*\d+\.)\s*/, '').trim()
              .replace(/\*\*(.*?)\*\*/g, '$1') // Remove ** markdown formatting
              .replace(/\*(.*?)\*/g, '$1')   // Remove * markdown formatting
              .replace(/^\*\d+\.?$/, '')     // Remove patterns like *3, *2, *3., etc.
              .replace(/^\d+\.?$/, '')       // Remove standalone numbers with/without period
          ).filter(line => line && line.trim() && line.trim() !== '*' && line.trim() !== '**' && !/^\*?\d+\.?\*?$/.test(line.trim()));
        } else {
          // If no bullet points found, split by newlines and filter empty lines
          thoughts = thoughtsMatch[1].split('\n')
            .map((line) => line.trim()
              .replace(/\*\*(.*?)\*\*/g, '$1') // Remove ** markdown formatting
              .replace(/\*(.*?)\*/g, '$1')   // Remove * markdown formatting
              .replace(/^\*\d+$/, '')        // Remove patterns like *3, *2, etc.
              .replace(/^\d+$/, '')          // Remove standalone numbers
            )
            .filter(line => line && line.trim() && line.trim() !== '*' && line.trim() !== '**' && !/^\*?\d+\*?$/.test(line.trim()));
        }
      }
      
      // Extract complexity information
      const timeComplexityPattern = /Time complexity:?\s*([\s\S]*?)(?=\n\s*(?:Space complexity|$))/i;
      const spaceComplexityPattern = /Space complexity:?\s*([\s\S]*?)(?=\n\s*(?:[A-Z][a-z]+:|$))/i;
      
      let timeComplexity = "O(n) - Linear time complexity because we only iterate through the array once. Each element is processed exactly one time, and the hashmap lookups are O(1) operations.";
      let spaceComplexity = "O(n) - Linear space complexity because we store elements in the hashmap. In the worst case, we might need to store all elements before finding the solution pair.";
      
      const timeMatch = responseContent.match(timeComplexityPattern);
      if (timeMatch && timeMatch[1]) {
        let cleanedTime = timeMatch[1].trim()
          .replace(/\*\*(.*?)\*\*/g, '$1') // Remove ** markdown formatting
          .replace(/\*(.*?)\*/g, '$1')   // Remove * markdown formatting
          .replace(/\s*-\s*\*\*\s*$/, '') // Remove trailing - ** 
          .replace(/\s*\*\*\s*$/, '')    // Remove trailing **
          .trim();
        
        // Only update if we have meaningful content
        if (cleanedTime && cleanedTime.length > 0) {
          timeComplexity = cleanedTime;
          
          if (!timeComplexity.match(/O\([^)]+\)/i)) {
            timeComplexity = `O(n) - ${timeComplexity}`;
          } else if (!timeComplexity.includes('-') && !timeComplexity.includes('because')) {
            const notationMatch = timeComplexity.match(/O\([^)]+\)/i);
            if (notationMatch) {
              const notation = notationMatch[0];
              const rest = timeComplexity.replace(notation, '').trim();
              if (rest) {
                timeComplexity = `${notation} - ${rest}`;
              }
            }
          }
        }
      }
      
      const spaceMatch = responseContent.match(spaceComplexityPattern);
      console.log("Space complexity match:", spaceMatch ? spaceMatch[1] : "No match found");
      if (spaceMatch && spaceMatch[1]) {
        let cleanedSpace = spaceMatch[1].trim()
          .replace(/\*\*(.*?)\*\*/g, '$1') // Remove ** markdown formatting
          .replace(/\*(.*?)\*/g, '$1')   // Remove * markdown formatting
          .replace(/\s*-\s*\*\*\s*$/, '') // Remove trailing - ** 
          .replace(/\s*\*\*\s*$/, '')    // Remove trailing **
          .trim();
        
        // Only update if we have meaningful content
        if (cleanedSpace && cleanedSpace.length > 0) {
          spaceComplexity = cleanedSpace;
          
          if (!spaceComplexity.match(/O\([^)]+\)/i)) {
            spaceComplexity = `O(n) - ${spaceComplexity}`;
          } else if (!spaceComplexity.includes('-') && !spaceComplexity.includes('because')) {
            const notationMatch = spaceComplexity.match(/O\([^)]+\)/i);
            if (notationMatch) {
              const notation = notationMatch[0];
              const rest = spaceComplexity.replace(notation, '').trim();
              if (rest) {
                spaceComplexity = `${notation} - ${rest}`;
              }
            }
          }
        }
      }

      const formattedResponse = {
        code: code,
        thoughts: thoughts.length > 0 ? thoughts : ["Solution approach based on efficiency and readability"],
        time_complexity: timeComplexity,
        space_complexity: spaceComplexity
      };

      return { success: true, data: formattedResponse };
    } catch (error: any) {
      if (axios.isCancel(error)) {
        return {
          success: false,
          error: "Processing was canceled by the user."
        };
      }
      
      if (error?.response?.status === 401) {
        return {
          success: false,
          error: "Invalid OpenAI API key. Please check your settings."
        };
      } else if (error?.response?.status === 429) {
        return {
          success: false,
          error: "OpenAI API rate limit exceeded or insufficient credits. Please try again later."
        };
      }
      
      console.error("Solution generation error:", error);
      return { success: false, error: error.message || "Failed to generate solution" };
    }
  }

  private async processExtraScreenshotsHelper(
    screenshots: Array<{ path: string; data: string }>,
    signal: AbortSignal
  ) {
    try {
      const problemInfo = this.deps.getProblemInfo();
      const language = await this.getLanguage();
      const config = configHelper.loadConfig();
      const mainWindow = this.deps.getMainWindow();

      if (!problemInfo) {
        throw new Error("No problem info available");
      }

      // Update progress status
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Processing debug screenshots...",
          progress: 30
        });
      }

      // Prepare the images for the API call
      const imageDataList = screenshots.map(screenshot => screenshot.data);
      
      let debugContent;
      
      if (config.apiProvider === "openai") {
        if (!this.openaiClient) {
          return {
            success: false,
            error: "OpenAI API key not configured. Please check your settings."
          };
        }
        
        const messages = [
          {
            role: "system" as const, 
            content: `You are a coding question solver helping debug and improve solutions. Analyze these screenshots which include either error messages, incorrect outputs, or test cases, and provide detailed debugging help.

Your response MUST follow this exact structure with these section headers (use ### for headers):
### Issues Identified
- List each issue as a bullet point with clear explanation

### Specific Improvements and Corrections
- List specific code changes needed as bullet points

### Optimizations
- List any performance optimizations if applicable

### Explanation of Changes Needed
Here provide a clear explanation of why the changes are needed

### Key Points
- Summary bullet points of the most important takeaways

If you include code examples, use proper markdown code blocks with language specification (e.g. \`\`\`java).`
          },
          {
            role: "user" as const,
            content: [
              {
                type: "text" as const, 
                text: `I'm solving this coding problem: "${problemInfo.problem_statement}" in ${language}. I need help with debugging or improving my solution. Here are screenshots of my code, the errors or test cases. Please provide a detailed analysis with:
1. What issues you found in my code
2. Specific improvements and corrections
3. Any optimizations that would make the solution better
4. A clear explanation of the changes needed` 
              },
              ...imageDataList.map(data => ({
                type: "image_url" as const,
                image_url: { url: `data:image/png;base64,${data}` }
              }))
            ]
          }
        ];

        if (mainWindow) {
          mainWindow.webContents.send("processing-status", {
            message: "Analyzing code and generating debug feedback...",
            progress: 60
          });
        }

        const debugResponse = await this.openaiClient.chat.completions.create({
          model: "gpt-4.1",
          messages: messages,
          max_tokens: 4000,
          temperature: 0.2
        });
        
        // Log token usage
        console.log('Token Usage - Debug Analysis:');
        console.log(`  Input tokens: ${debugResponse.usage.prompt_tokens}`);
        console.log(`  Output tokens: ${debugResponse.usage.completion_tokens}`);
        console.log(`  Total tokens: ${debugResponse.usage.total_tokens}`);
        
        debugContent = debugResponse.choices[0].message.content;
      } else if (config.apiProvider === "gemini")  {
        if (!this.geminiApiKey) {
          return {
            success: false,
            error: "Gemini API key not configured. Please check your settings."
          };
        }
        
        try {
          const debugPrompt = `
You are a coding question solver helping debug and improve solutions. Analyze these screenshots which include either error messages, incorrect outputs, or test cases, and provide detailed debugging help.

I'm solving this coding problem: "${problemInfo.problem_statement}" in ${language}. I need help with debugging or improving my solution.

YOUR RESPONSE MUST FOLLOW THIS EXACT STRUCTURE WITH THESE SECTION HEADERS:
### Issues Identified
- List each issue as a bullet point with clear explanation

### Specific Improvements and Corrections
- List specific code changes needed as bullet points

### Optimizations
- List any performance optimizations if applicable

### Explanation of Changes Needed
Here provide a clear explanation of why the changes are needed

### Key Points
- Summary bullet points of the most important takeaways

If you include code examples, use proper markdown code blocks with language specification (e.g. \`\`\`java).
`;

          const geminiMessages = [
            {
              role: "user",
              parts: [
                { text: debugPrompt },
                ...imageDataList.map(data => ({
                  inlineData: {
                    mimeType: "image/png",
                    data: data
                  }
                }))
              ]
            }
          ];

          if (mainWindow) {
            mainWindow.webContents.send("processing-status", {
              message: "Analyzing code and generating debug feedback with Gemini...",
              progress: 60
            });
          }

          const response = await axios.default.post(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${this.geminiApiKey}`,
            {
              contents: geminiMessages,
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 4000
              }
            },
            { signal }
          );

          const responseData = response.data as GeminiResponse;
          
          if (!responseData.candidates || responseData.candidates.length === 0) {
            throw new Error("Empty response from Gemini API");
          }
          
          debugContent = responseData.candidates[0].content.parts[0].text;
        } catch (error) {
          console.error("Error using Gemini API for debugging:", error);
          return {
            success: false,
            error: "Failed to process debug request with Gemini API. Please check your API key or try again later."
          };
        }
      } else if (config.apiProvider === "anthropic") {
        if (!this.anthropicClient) {
          return {
            success: false,
            error: "Anthropic API key not configured. Please check your settings."
          };
        }
        
        try {
          const debugPrompt = `
You are a coding question solver helping debug and improve solutions. Analyze these screenshots which include either error messages, incorrect outputs, or test cases, and provide detailed debugging help.

I'm solving this coding problem: "${problemInfo.problem_statement}" in ${language}. I need help with debugging or improving my solution.

YOUR RESPONSE MUST FOLLOW THIS EXACT STRUCTURE WITH THESE SECTION HEADERS:
### Issues Identified
- List each issue as a bullet point with clear explanation

### Specific Improvements and Corrections
- List specific code changes needed as bullet points

### Optimizations
- List any performance optimizations if applicable

### Explanation of Changes Needed
Here provide a clear explanation of why the changes are needed

### Key Points
- Summary bullet points of the most important takeaways

If you include code examples, use proper markdown code blocks with language specification.
`;

          const messages = [
            {
              role: "user" as const,
              content: [
                {
                  type: "text" as const,
                  text: debugPrompt
                },
                ...imageDataList.map(data => ({
                  type: "image" as const,
                  source: {
                    type: "base64" as const,
                    media_type: "image/png" as const, 
                    data: data
                  }
                }))
              ]
            }
          ];

          if (mainWindow) {
            mainWindow.webContents.send("processing-status", {
              message: "Analyzing code and generating debug feedback with Claude...",
              progress: 60
            });
          }

          const response = await this.anthropicClient.messages.create({
            model: "claude-sonnet-4-20250514",
            max_tokens: 4000,
            messages: messages,
            temperature: 0.2
          });
          
          debugContent = (response.content[0] as { type: 'text', text: string }).text;
        } catch (error: any) {
          console.error("Error using Anthropic API for debugging:", error);
          
          // Add specific handling for Claude's limitations
          if (error.status === 429) {
            return {
              success: false,
              error: "Claude API rate limit exceeded. Please wait a few minutes before trying again."
            };
          } else if (error.status === 413 || (error.message && error.message.includes("token"))) {
            return {
              success: false,
              error: "Your screenshots contain too much information for Claude to process. Switch to OpenAI or Gemini in settings which can handle larger inputs."
            };
          }
          
          return {
            success: false,
            error: "Failed to process debug request with Anthropic API. Please check your API key or try again later."
          };
        }
      }
      
      
      if (mainWindow) {
        mainWindow.webContents.send("processing-status", {
          message: "Debug analysis complete",
          progress: 100
        });
      }

      let extractedCode = "// Debug mode - see analysis below";
      const codeMatch = debugContent.match(/```(?:[a-zA-Z]+)?([\s\S]*?)```/);
      if (codeMatch && codeMatch[1]) {
        extractedCode = codeMatch[1].trim();
      }

      let formattedDebugContent = debugContent;
      
      if (!debugContent.includes('# ') && !debugContent.includes('## ')) {
        formattedDebugContent = debugContent
          .replace(/issues identified|problems found|bugs found/i, '## Issues Identified')
          .replace(/code improvements|improvements|suggested changes/i, '## Code Improvements')
          .replace(/optimizations|performance improvements/i, '## Optimizations')
          .replace(/explanation|detailed analysis/i, '## Explanation');
      }

      const bulletPoints = formattedDebugContent.match(/(?:^|\n)[ ]*(?:[-*•]|\d+\.)[ ]+([^\n]+)/g);
      const thoughts = bulletPoints 
        ? bulletPoints.map(point => point.replace(/^[ ]*(?:[-*•]|\d+\.)[ ]+/, '').trim()).slice(0, 5)
        : ["Debug analysis based on your screenshots"];
      
      const response = {
        code: extractedCode,
        debug_analysis: formattedDebugContent,
        thoughts: thoughts,
        time_complexity: "N/A - Debug mode",
        space_complexity: "N/A - Debug mode"
      };

      return { success: true, data: response };
    } catch (error: any) {
      console.error("Debug processing error:", error);
      return { success: false, error: error.message || "Failed to process debug request" };
    }
  }

  public cancelOngoingRequests(): void {
    let wasCancelled = false;

    if (this.currentProcessingAbortController) {
      this.currentProcessingAbortController.abort();
      this.currentProcessingAbortController = null;
      wasCancelled = true;
    }

    if (this.currentExtraProcessingAbortController) {
      this.currentExtraProcessingAbortController.abort();
      this.currentExtraProcessingAbortController = null;
      wasCancelled = true;
    }

    this.deps.setHasDebugged(false);

    this.deps.setProblemInfo(null);

    const mainWindow = this.deps.getMainWindow()
    if (wasCancelled && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(this.deps.PROCESSING_EVENTS.NO_SCREENSHOTS)
    }
  }

  /**
   * Analyze screenshots with a specific model and provider
   */
  private async analyzeWithSpecificModel(
    screenshots: Array<{ path: string; data: string }>,
    type: "mcq" | "extraction",
    model: string,
    provider: "openai" | "anthropic" | "gemini",
    apiKey: string,
    signal: AbortSignal
  ): Promise<any> {
    try {
      const language = await this.getLanguage();
      
      if (provider === "openai") {
        return await this.analyzeWithOpenAI(screenshots, type, model, apiKey, language, signal);
      } else if (provider === "anthropic") {
        return await this.analyzeWithAnthropic(screenshots, type, model, apiKey, language, signal);
      } else if (provider === "gemini") {
        return await this.analyzeWithGemini(screenshots, type, model, apiKey, language, signal);
      }
      
      throw new Error(`Unsupported provider: ${provider}`);
    } catch (error: any) {
      console.error(`Error in analyzeWithSpecificModel (${provider} ${model}):`, error);
      return {
        success: false,
        error: error.message || `Failed to analyze with ${provider} ${model}`
      };
    }
  }

  /**
   * Generate solution with a specific model and provider
   */
  private async generateSolutionWithSpecificModel(
    problem: string,
    language: string,
    model: string,
    provider: "openai" | "anthropic" | "gemini",
    apiKey: string,
    signal: AbortSignal
  ): Promise<any> {
    try {
      if (provider === "openai") {
        return await this.generateSolutionWithOpenAI(problem, language, model, apiKey, signal);
      } else if (provider === "anthropic") {
        return await this.generateSolutionWithAnthropic(problem, language, model, apiKey, signal);
      } else if (provider === "gemini") {
        return await this.generateSolutionWithGemini(problem, language, model, apiKey, signal);
      }
      
      throw new Error(`Unsupported provider: ${provider}`);
    } catch (error: any) {
      console.error(`Error in generateSolutionWithSpecificModel (${provider} ${model}):`, error);
      return {
        success: false,
        error: error.message || `Failed to generate solution with ${provider} ${model}`
      };
    }
  }

  // Helper methods for each provider
  private async analyzeWithOpenAI(screenshots: any[], type: string, model: string, apiKey: string, language: string, signal: AbortSignal): Promise<any> {
    const client = new OpenAI({ apiKey, timeout: 60000, maxRetries: 2 });
    
    const prompt = type === "mcq" 
      ? "Analyze this multiple choice question. Extract the question, options, correct answer, and provide explanation."
      : `Extract the coding problem from these screenshots. Focus on the problem statement, constraints, and examples. Language: ${language}`;
    
    const response = await client.chat.completions.create({
      model: model,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: prompt },
          ...screenshots.map(s => ({
            type: "image_url" as const,
            image_url: { url: `data:image/png;base64,${s.data}` }
          }))
        ]
      }],
      max_tokens: 2000
    }, { signal });
    
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error("No response from OpenAI");
    
    return {
      success: true,
      data: type === "mcq" 
        ? this.parseMCQResponse(content)
        : { problem: content }
    };
  }

  private async analyzeWithAnthropic(screenshots: any[], type: string, model: string, apiKey: string, language: string, signal: AbortSignal): Promise<any> {
    const client = new Anthropic({ apiKey, timeout: 60000, maxRetries: 2 });
    
    // For Claude Sonnet 4 in MCQ mode, use minimal prompt to let Claude guess the content
    const isClaudeSonnet4MCQ = type === "mcq" && model === "claude-sonnet-4-20250514";
    
    const prompt = isClaudeSonnet4MCQ
      ? "" // No prompt - let Claude guess the content
      : type === "mcq" 
        ? "Analyze ALL multiple choice questions from the screenshot(s). For each question found, extract: 1) The exact question text, 2) All available options (A, B, C, D, etc.), 3) The correct answer, and 4) A detailed explanation. If there are multiple questions, analyze each one separately. Format your response clearly with each question numbered and include: Question, Options, Correct Answer, and Explanation for each.\n\nIMPORTANT INSTRUCTIONS:\n1. Be confident in your calculations - do not express uncertainty or suggest your calculations might be wrong\n2. If you need to recalculate, do so and provide the corrected answer confidently\n3. Do not say things like 'my calculation suggested B but the answer might be C' - instead recalculate and give the definitive correct answer\n4. After analyzing all questions, provide a FINAL SUMMARY section at the end with the format:\n\n## FINAL ANSWERS\nQ1: [Letter] - [Brief calculation summary]\nQ2: [Letter] - [Brief calculation summary]\nQ3: [Letter] - [Brief calculation summary]\n\nThis summary should contain your final, verified answers after all calculations. Be definitive and confident in these final answers."
        : `Extract the coding problem from these screenshots. Focus on the problem statement, constraints, and examples. Language: ${language}`;
    
    // Build content array - only include text if prompt is not empty
    const messageContent: any[] = [];
    if (prompt) {
      messageContent.push({ type: "text", text: prompt });
    }
    messageContent.push(...screenshots.map(s => ({
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png" as const,
        data: s.data
      }
    })));
    
    const response = await client.messages.create({
      model: model,
      max_tokens: 2000,
      messages: [{
        role: "user",
        content: messageContent
      }]
    }, { signal });
    
    const content = response.content[0]?.type === "text" ? response.content[0].text : "";
    if (!content) throw new Error("No response from Anthropic");
    
    console.log(`DEBUG: Raw Anthropic response for ${type}:`, content);
    
    // For Claude Sonnet 4 MCQ mode, return raw response with line breaking
    if (isClaudeSonnet4MCQ) {
      const brokenContent = this.breakLinesAt80Chars(content);
      return {
        success: true,
        data: {
          question: "Raw Claude Response",
          options: [],
          answer: "",
          explanation: brokenContent,
          rawResponse: true
        }
      };
    }
    
    return {
      success: true,
      data: type === "mcq" 
        ? this.parseMCQResponse(content)
        : { problem: content }
    };
  }

  private async analyzeWithGemini(screenshots: any[], type: string, model: string, apiKey: string, language: string, signal: AbortSignal): Promise<any> {
    const prompt = type === "mcq" 
      ? "Analyze this multiple choice question. Extract the question, options, correct answer, and provide explanation."
      : `Extract the coding problem from these screenshots. Focus on the problem statement, constraints, and examples. Language: ${language}`;
    
    const parts = [
      { text: prompt },
      ...screenshots.map(s => ({
        inlineData: {
          mimeType: "image/png",
          data: s.data
        }
      }))
    ];
    
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { maxOutputTokens: 2000 }
        }),
        signal
      }
    );
    
    const data = await response.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) throw new Error("No response from Gemini");
    
    return {
      success: true,
      data: type === "mcq" 
        ? this.parseMCQResponse(content)
        : { problem: content }
    };
  }

  private async generateSolutionWithOpenAI(problem: string, language: string, model: string, apiKey: string, signal: AbortSignal): Promise<any> {
    const client = new OpenAI({ apiKey, timeout: 60000, maxRetries: 2 });
    
    const response = await client.chat.completions.create({
      model: model,
      messages: [{
        role: "user",
        content: `Solve this coding problem in ${language}:\n\n${problem}`
      }],
      max_tokens: 2000
    }, { signal });
    
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error("No solution from OpenAI");
    
    return { success: true, data: { solution: content } };
  }

  private async generateSolutionWithAnthropic(problem: string, language: string, model: string, apiKey: string, signal: AbortSignal): Promise<any> {
    console.log(`DEBUG: Starting solution generation with Anthropic ${model}`);
    console.log(`DEBUG: Problem length: ${problem.length}`);
    console.log(`DEBUG: Language: ${language}`);
    
    const client = new Anthropic({ apiKey, timeout: 60000, maxRetries: 2 });
    
    const response = await client.messages.create({
      model: model,
      max_tokens: 2000,
      messages: [{
        role: "user",
        content: `Solve this coding problem in ${language}:\n\n${problem}`
      }]
    }, { signal });
    
    console.log(`DEBUG: Raw Anthropic response for solution:`, response);
    
    const content = response.content[0]?.type === "text" ? response.content[0].text : "";
    console.log(`DEBUG: Extracted solution content length: ${content.length}`);
    console.log(`DEBUG: Solution content preview: ${content.substring(0, 200)}...`);
    
    if (!content) throw new Error("No solution from Anthropic");
    
    return { success: true, data: { solution: content } };
  }

  private async generateSolutionWithGemini(problem: string, language: string, model: string, apiKey: string, signal: AbortSignal): Promise<any> {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: `Solve this coding problem in ${language}:\n\n${problem}` }]
          }],
          generationConfig: { maxOutputTokens: 2000 }
        }),
        signal
      }
    );
    
    const data = await response.json();
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) throw new Error("No solution from Gemini");
    
    return { success: true, data: { solution: content } };
  }

  private parseMCQResponse(content: string): any {
    console.log("DEBUG: Raw AI response for MCQ parsing:", content);
    console.log("DEBUG: Content length:", content.length);
    
    try {
      // First try to parse as JSON if the AI returned structured data
      if (content.includes('{') && content.includes('}')) {
        console.log("DEBUG: Found JSON-like content, attempting to parse");
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          console.log("DEBUG: Parsed JSON from AI response:", parsed);
          
          // Handle array of questions
          if (parsed.questions && Array.isArray(parsed.questions)) {
            console.log("DEBUG: Found questions array with", parsed.questions.length, "questions");
            return this.formatMultipleQuestions(parsed.questions, content);
          }
          
          // Handle single question
          console.log("DEBUG: Treating as single question from JSON");
          return this.formatSingleQuestion({
            question: parsed.question || parsed.question_text || "Question not found",
            options: parsed.options || ["Option A", "Option B", "Option C", "Option D"],
            answer: parsed.answer || parsed.correct_answer || "A",
            explanation: parsed.explanation || content
          });
        }
      }
      
      // Parse natural language response for multiple questions
      console.log("DEBUG: No JSON found, parsing as natural language");
      const questions = this.extractMultipleQuestionsFromText(content);
      console.log("DEBUG: Extracted", questions.length, "questions from text");
      
      // Check for final answers section and override if found
      const finalAnswers = this.extractFinalAnswers(content);
      if (finalAnswers.length > 0) {
        console.log("DEBUG: Found final answers section, overriding:", finalAnswers);
        // Override answers in questions array
        finalAnswers.forEach((finalAnswer: {letter: string, reason?: string}, index: number) => {
          if (questions[index]) {
            const oldAnswer = questions[index].answer;
            questions[index].answer = finalAnswer.letter;
            console.log(`DEBUG: Overrode Q${index + 1} answer from ${oldAnswer} to ${finalAnswer.letter}`);
          }
        });
      }
      
      if (questions.length > 1) {
        console.log("DEBUG: Using multiple questions format");
        return this.formatMultipleQuestions(questions, content);
      } else if (questions.length === 1) {
        console.log("DEBUG: Using single question format from extracted questions");
        return this.formatSingleQuestion(questions[0]);
      }
      
      // Fallback: treat entire content as single question
      console.log("DEBUG: Using fallback single question parsing");
      const fallbackQuestion = this.extractSingleQuestionFromText(content);
      return this.formatSingleQuestion(fallbackQuestion);
      
    } catch (error) {
      console.error("Error parsing MCQ response:", error);
      return {
        question: "Question extraction failed",
        options: ["Option A", "Option B", "Option C", "Option D"],
        answer: "A",
        explanation: content
      };
    }
  }
  
  private extractMultipleQuestionsFromText(content: string): any[] {
    console.log("DEBUG: Starting multiple question extraction");
    const questions: any[] = [];
    const lines = content.split('\n').filter(line => line.trim());
    console.log("DEBUG: Processing", lines.length, "lines");
    
    let currentQuestion = "";
    let currentOptions: string[] = [];
    let currentAnswers: string[] = [];  // Collect all answers found
    let currentExplanation = "";
    let inExplanation = false;
    let inQuestionSection = false;
    
    // Try different question detection patterns
    const questionPatterns = [
      /^\*\*Question\s*(\d+):\*\*$/i,  // **Question 1:**
      /^##\s*Question\s*(\d+)$/i,  // ## Question 1
      /^Question\s*(\d+)[:.]?\s*(.+)/i,  // Question 1: or Question 1
      /^Q\s*(\d+)[:.]?\s*(.+)/i,  // Q1: or Q1
      /^(\d+)\s*[.):]+\s*(.+)/,  // 1) or 1. or 1:
      /^([A-Z]\d+)[:.]\s*(.+)/i,  // A1: or B2:
    ];
    
    // Check if we're in the FINAL ANSWERS section
    let inFinalAnswersSection = false;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      console.log(`DEBUG: Processing line ${i}: "${line}"`);
      
      // Check if we've entered the FINAL ANSWERS section
      if (line.match(/^##\s*FINAL\s*ANSWERS?/i)) {
        console.log("DEBUG: Entered FINAL ANSWERS section, stopping question parsing");
        inFinalAnswersSection = true;
        break;
      }
      
      // Skip processing if we're in final answers section
      if (inFinalAnswersSection) {
        continue;
      }
      
      // Try to match question patterns
      let questionMatch = null;
      for (let j = 0; j < questionPatterns.length; j++) {
        const pattern = questionPatterns[j];
        questionMatch = line.match(pattern);
        if (questionMatch) {
          console.log(`DEBUG: Found question match with pattern ${j}:`, questionMatch);
          console.log(`DEBUG: Pattern was:`, pattern);
          console.log(`DEBUG: Line was:`, line);
          break;
        }
      }
      
      if (!questionMatch && line.includes('Question')) {
        console.log(`DEBUG: Line contains 'Question' but no pattern matched: "${line}"`);
      }
      
      if (questionMatch) {
        // Save previous question if exists
        if (currentQuestion) {
          const finalAnswer = currentAnswers.length > 0 ? currentAnswers[currentAnswers.length - 1] : "A";
          console.log("DEBUG: Saving previous question:", currentQuestion);
          console.log(`DEBUG: Found ${currentAnswers.length} answers for this question:`, currentAnswers, "Selected:", finalAnswer);
          questions.push({
            question: this.stripMarkdown(currentQuestion),
            options: currentOptions.map(opt => this.stripMarkdown(opt)),
            answer: finalAnswer,
            explanation: this.stripMarkdown(currentExplanation || "No explanation provided")
          });
        }
        
        // Start new question
        // For **Question 1:** or ## Question 1 format, the actual question is on the next line
        if (questionMatch[0].startsWith('**Question') || questionMatch[0].startsWith('##')) {
          currentQuestion = null; // Will be set when we find **Question:** line
          inQuestionSection = true;
        } else {
          currentQuestion = questionMatch[3] || questionMatch[2] || line;
          inQuestionSection = false;
        }
        currentOptions = [];
        currentAnswers = [];
        currentExplanation = "";
        inExplanation = false;
        console.log("DEBUG: Started new question section:", questionMatch[0]);
        continue;
      }
      
      // Look for actual question text after ## Question N
      const questionTextMatch = line.match(/^\*\*Question:\*\*\s*(.+)/i);
      if (questionTextMatch && currentQuestion === null) {
        currentQuestion = questionTextMatch[1];
        console.log("DEBUG: Found question text:", currentQuestion);
        continue;
      }
      
      // Look for options with more flexible patterns
      const optionPatterns = [
        /^-\s*([A-D])\)\s*(.+)/,  // - A) format
        /^-\s*\(([A-D])\)\s*(.+)/,  // - (A) format
        /^([A-D])\)\s*(.+)/,  // A) format
        /^([A-D])[.)\s](.+)/,  // A) or A. or A 
        /^\(?([A-D])\)?[.)\s](.+)/,  // (A) or A) or A.
        /^([A-D])[:.]\s*(.+)/,  // A: or A.
      ];
      
      let optionMatch = null;
      for (let i = 0; i < optionPatterns.length; i++) {
        const pattern = optionPatterns[i];
        optionMatch = line.match(pattern);
        if (optionMatch && !inExplanation) {
          console.log(`DEBUG: Found option with pattern ${i}:`, optionMatch[1], "-", optionMatch[2]);
          currentOptions.push(optionMatch[2].trim());
          break;
        }
      }
      
      if (!optionMatch && line.match(/^[\-\(]?[A-D][\)\.]/) && !inExplanation) {
        console.log(`DEBUG: Line looks like option but no pattern matched: "${line}"`);
      }
      
      if (optionMatch) continue;
      
      // Look for answer patterns with more flexibility
      const answerPatterns = [
        /\*\*Correct\s*Answer:\*\*\s*([A-D])\)/i,  // **Correct Answer:** D)
        /Correct\s*Answer:\s*([A-D])\)/i,  // Correct Answer: D)
        /\*\*Correct\s*Answer:\*\*\s*\(([A-D])\)/i,  // **Correct Answer:** (D)
        /Correct\s*Answer:\s*\(([A-D])\)/i,  // Correct Answer: (D)
        /(?:correct\s*answer|answer)\s*(?:is\s*)?([A-D])\)/i,  // answer is D)
        /^([A-D])\s*(?:is\s*)?(?:the\s*)?(?:correct|answer)/i,
      ];
      
      let answerMatch = null;
      for (let i = 0; i < answerPatterns.length; i++) {
        const pattern = answerPatterns[i];
        answerMatch = line.match(pattern);
        if (answerMatch) {
          console.log(`DEBUG: Found answer with pattern ${i}:`, answerMatch[1]);
          console.log(`DEBUG: Answer pattern was:`, pattern);
          console.log(`DEBUG: Full line was: "${line}"`);
          const newAnswer = answerMatch[1].toUpperCase();
          currentAnswers.push(newAnswer);
          console.log(`DEBUG: Added answer to array. Total answers for this question: ${currentAnswers.length}`, currentAnswers);
          inExplanation = true;
          break;
        }
      }
      
      if (!answerMatch && line.toLowerCase().includes('correct') && line.match(/[A-D]/)) {
        console.log(`DEBUG: Line contains 'correct' and letter but no pattern matched: "${line}"`);
      }
      
      if (answerMatch) continue;
      
      // Look for explanation markers
      if (line.toLowerCase().includes('explanation') || line.toLowerCase().includes('because') || inExplanation) {
        inExplanation = true;
        if (!line.toLowerCase().match(/^explanation[:.]?/)) {
          currentExplanation += (currentExplanation ? " " : "") + line;
        }
        continue;
      }
      
      // If we have a current question but no specific pattern, might be part of question or explanation
      if (currentQuestion && !optionMatch && !answerMatch) {
        if (line.includes('?') && !inExplanation) {
          currentQuestion += " " + line;
        } else if (inExplanation) {
          currentExplanation += (currentExplanation ? " " : "") + line;
        } else if (line.length > 10) { // Likely continuation of question
          currentQuestion += " " + line;
        }
      }
    }
    
    // Don't forget the last question
    if (currentQuestion) {
      console.log("DEBUG: Saving final question:", currentQuestion);
      questions.push({
        question: this.stripMarkdown(currentQuestion),
        options: currentOptions.map(opt => this.stripMarkdown(opt)),
        answer: currentAnswers.length > 0 ? currentAnswers[currentAnswers.length - 1] : "A",
        explanation: this.stripMarkdown(currentExplanation || "No explanation provided")
      });
    }
    
    console.log(`DEBUG: Extracted ${questions.length} questions:`, questions);
    return questions;
  }
  
  private extractFinalAnswers(content: string): Array<{letter: string, reason?: string}> {
    const finalAnswers: Array<{letter: string, reason?: string}> = [];
    
    // Look for ## FINAL ANSWERS section
    const finalAnswersMatch = content.match(/##\s*FINAL\s*ANSWERS?([\s\S]*?)(?=\n##|$)/i);
    if (!finalAnswersMatch) {
      console.log("DEBUG: No ## FINAL ANSWERS section found");
      return finalAnswers;
    }
    
    const finalAnswersSection = finalAnswersMatch[1];
    console.log("DEBUG: Found FINAL ANSWERS section:", finalAnswersSection);
    
    // Parse Q1: D - reason, Q2: A - reason, etc.
    const lines = finalAnswersSection.split('\n').filter(line => line.trim());
    for (const line of lines) {
      const match = line.match(/Q(\d+):\s*([A-D])(?:\s*-\s*(.+))?/i);
      if (match) {
        const questionNum = parseInt(match[1]);
        const letter = match[2].toUpperCase();
        const reason = match[3] || '';
        
        console.log(`DEBUG: Parsed final answer Q${questionNum}: ${letter} - ${reason}`);
        finalAnswers[questionNum - 1] = { letter, reason };
      }
    }
    
    return finalAnswers;
  }

  private stripMarkdown(text: string): string {
    if (!text) return text;
    return text
      .replace(/\*\*(.*?)\*\*/g, '$1')  // Remove **bold**
      .replace(/\*(.*?)\*/g, '$1')     // Remove *italic*
      .replace(/#{1,6}\s*/g, '')       // Remove # headers
      .replace(/`(.*?)`/g, '$1')       // Remove `code`
      .replace(/\[(.*?)\]\(.*?\)/g, '$1') // Remove [text](link)
      .trim();
  }
  
  private extractSingleQuestionFromText(content: string): any {
    const lines = content.split('\n').filter(line => line.trim());
    let question = "Question not clearly identified";
    let options: string[] = [];
    let answer = "Answer not found";
    let explanation = content;
    
    // Look for question patterns
    for (const line of lines) {
      if (line.toLowerCase().includes('question') && line.includes('?')) {
        question = line.replace(/.*question[:\s]*/i, '').trim();
        break;
      } else if (line.includes('?') && !line.match(/^[A-D][.)\s]/)) {
        question = line.trim();
        break;
      }
    }
    
    // Look for options
    for (const line of lines) {
      const optionMatch = line.match(/^[A-D][.)\s](.+)/);
      if (optionMatch) {
        options.push(optionMatch[1].trim());
      }
    }
    
    // Look for answer
    for (const line of lines) {
      const answerMatch = line.match(/(?:answer|correct)[:\s]*([A-D])/i);
      if (answerMatch) {
        answer = answerMatch[1].toUpperCase();
        break;
      }
    }
    
    return { question, options, answer, explanation };
  }
  
  private formatSingleQuestion(questionData: any): any {
    return {
      question: questionData.question,
      options: questionData.options,
      answer: questionData.answer,
      explanation: questionData.explanation
    };
  }
  
  private breakLinesAt80Chars(text: string): string {
    const lines = text.split('\n');
    const result: string[] = [];
    
    for (const line of lines) {
      if (line.length <= 80) {
        result.push(line);
        continue;
      }
      
      let currentLine = '';
      const words = line.split(' ');
      
      for (const word of words) {
        if (currentLine.length + word.length + 1 <= 80) {
          currentLine += (currentLine ? ' ' : '') + word;
        } else {
          if (currentLine) {
            result.push(currentLine);
          }
          currentLine = word;
        }
      }
      
      if (currentLine) {
        result.push(currentLine);
      }
    }
    
    return result.join('\n');
  }

  private formatMultipleQuestions(questions: any[], fullContent: string): any {
    const questionSummary = questions.map((q, idx) => `Q${idx + 1}: ${q.question}`).join('\n\n');
    const answerSummary = questions.map((q, idx) => `Q${idx + 1}: ${q.answer} - ${q.explanation}`).join('\n\n');
    
    return {
      question: `Multiple Questions Found (${questions.length} total):\n\n${questionSummary}`,
      options: questions.flatMap(q => q.options),
      answer: questions.map(q => q.answer).join(', '),
      explanation: `Answers to all ${questions.length} questions:\n\n${answerSummary}`,
      allQuestions: questions // Keep all questions for detailed formatting
    };
  }
}
